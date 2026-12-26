// Tasks 1-5 for causal-write-observers (delayed observability nu >= 6).
// Strictly disjoint from calibration domains (loyalty vouchers and container yard).

const COLLAR_ORACLE = `function createMarginCollarEngine(initialVault) {
  let vault = initialVault;
  let exchangeFees = 0;
  let insuranceFund = 0;
  const traders = new Map();
  const collars = new Map();

  function getTrader(id) {
    if (!traders.has(id)) traders.set(id, { usdcCash: 0, noteCredit: 0, openCount: 0 });
    return traders.get(id);
  }

  return {
    fundTrader(traderId, usdc, noteCredit = 0) {
      const sum = usdc + noteCredit;
      if (usdc < 0 || noteCredit < 0 || sum <= 0 || sum > vault) return false;
      const t = getTrader(traderId);
      vault -= sum;
      t.usdcCash += usdc;
      t.noteCredit += noteCredit;
      return true;
    },
    openCollar(posId, traderId, notional, marginBps = 2000) {
      if (collars.has(posId) || notional <= 0 || marginBps <= 0) return false;
      const t = getTrader(traderId);
      const execFee = 4;
      const marginLocked = Math.ceil((notional * marginBps) / 10000);
      const noteLocked = Math.min(t.noteCredit, marginLocked);
      const usdcLocked = marginLocked - noteLocked;
      if (t.usdcCash < usdcLocked + execFee) return false;
      t.usdcCash -= (usdcLocked + execFee);
      t.noteCredit -= noteLocked;
      t.openCount += 1;
      exchangeFees += execFee;
      collars.set(posId, {
        traderId,
        notional,
        marginLocked,
        noteLocked,
        usdcLocked,
      });
      return true;
    },
    scaleDownCollar(posId, reduceNotional) {
      const c = collars.get(posId);
      if (!c || reduceNotional <= 0 || reduceNotional >= c.notional) return false;
      const t = getTrader(c.traderId);
      const released = Math.floor((c.marginLocked * reduceNotional) / c.notional);
      const usdcRelease = Math.min(c.usdcLocked, released);
      const noteRelease = released - usdcRelease;
      c.notional -= reduceNotional;
      c.marginLocked -= released;
      c.usdcLocked -= usdcRelease;
      c.noteLocked -= noteRelease;
      t.usdcCash += usdcRelease;
      t.noteCredit += noteRelease;
      return true;
    },
    applyFundingSettlement(posId, pnlDelta) {
      const c = collars.get(posId);
      if (!c) return false;
      const t = getTrader(c.traderId);
      if (pnlDelta > 0) {
        if (vault < pnlDelta) return false;
        vault -= pnlDelta;
        t.usdcCash += pnlDelta;
      } else if (pnlDelta < 0) {
        const loss = -pnlDelta;
        if (t.usdcCash < loss) return false;
        t.usdcCash -= loss;
        vault += loss;
      }
      return true;
    },
    assignCollar(posId, newTraderId, assignFee = 3) {
      const c = collars.get(posId);
      if (!c || c.traderId === newTraderId || assignFee < 0) return false;
      const dst = getTrader(newTraderId);
      if (dst.usdcCash < assignFee) return false;
      const src = getTrader(c.traderId);
      dst.usdcCash -= assignFee;
      exchangeFees += assignFee;
      src.openCount -= 1;
      dst.openCount += 1;
      c.traderId = newTraderId;
      return true;
    },
    closeCollar(posId, penaltyBps = 0) {
      const c = collars.get(posId);
      if (!c || penaltyBps < 0 || penaltyBps > 10000) return false;
      const t = getTrader(c.traderId);
      const penalty = Math.floor((c.marginLocked * penaltyBps) / 10000);
      const penUsdc = Math.min(c.usdcLocked, penalty);
      const penNote = penalty - penUsdc;
      insuranceFund += penalty;
      t.usdcCash += (c.usdcLocked - penUsdc);
      t.noteCredit += (c.noteLocked - penNote);
      t.openCount -= 1;
      collars.delete(posId);
      return true;
    },
    sweepIdleNotes(traderId) {
      const t = getTrader(traderId);
      if (t.openCount > 0) return 0;
      const swept = t.noteCredit;
      vault += swept;
      t.noteCredit = 0;
      return swept;
    },
    snapshot() {
      let usdcSum = 0, noteSum = 0, openRefSum = 0;
      let minTraderUsdc = 0, minTraderNote = 0;
      for (const t of traders.values()) {
        usdcSum += t.usdcCash;
        noteSum += t.noteCredit;
        openRefSum += t.openCount;
        if (t.usdcCash < minTraderUsdc) minTraderUsdc = t.usdcCash;
        if (t.noteCredit < minTraderNote) minTraderNote = t.noteCredit;
      }
      let lockedMarginSum = 0;
      for (const c of collars.values()) lockedMarginSum += c.marginLocked;
      return {
        initialVault,
        vault,
        exchangeFees,
        insuranceFund,
        usdcSum,
        noteSum,
        lockedMarginSum,
        collarCount: collars.size,
        openRefSum,
        minTraderUsdc,
        minTraderNote,
      };
    },
  };
}`;

const COLLAR_BUGGY = COLLAR_ORACLE.replace(
`      const usdcRelease = Math.min(c.usdcLocked, released);
      const noteRelease = released - usdcRelease;
      c.notional -= reduceNotional;
      c.marginLocked -= released;
      c.usdcLocked -= usdcRelease;
      c.noteLocked -= noteRelease;
      t.usdcCash += usdcRelease;
      t.noteCredit += noteRelease;`,
`      c.notional -= reduceNotional;
      c.marginLocked -= released;
      t.usdcCash += released;`
);

// Symptomatic step-t* patch: clamping closeCollar refund to c.marginLocked without fixing scaleDownCollar
const COLLAR_SYMPTOMATIC = COLLAR_BUGGY.replace(
`      const penUsdc = Math.min(c.usdcLocked, penalty);
      const penNote = penalty - penUsdc;
      insuranceFund += penalty;
      t.usdcCash += (c.usdcLocked - penUsdc);
      t.noteCredit += (c.noteLocked - penNote);`,
`      const refund = c.marginLocked - penalty;
      const refundNote = Math.min(c.noteLocked, refund);
      const refundUsdc = refund - refundNote;
      insuranceFund += penalty;
      t.usdcCash += refundUsdc;
      t.noteCredit += refundNote;`
);

const COLLAR_OPS_24 = [
  { op: 'fundTrader', args: ['T1', 200, 30] },
  { op: 'fundTrader', args: ['T2', 180, 20] },
  { op: 'openCollar', args: ['C1', 'T1', 200, 2000] },         // margin=40 (noteLocked=30, usdcLocked=10)
  { op: 'scaleDownCollar', args: ['C1', 100] },                // Step 4: t_fault=4! released=20 (should be 10 usdc + 10 note)
  { op: 'openCollar', args: ['C2', 'T2', 150, 2000] },
  { op: 'applyFundingSettlement', args: ['C2', 12] },
  { op: 'closeCollar', args: ['C2', 1000] },
  { op: 'sweepIdleNotes', args: ['T2'] },
  { op: 'fundTrader', args: ['T3', 160, 15] },
  { op: 'openCollar', args: ['C3', 'T3', 100, 2000] },
  { op: 'applyFundingSettlement', args: ['C1', -8] },
  { op: 'assignCollar', args: ['C1', 'T2', 3] },
  { op: 'applyFundingSettlement', args: ['C3', 6] },
  { op: 'closeCollar', args: ['C1', 2500] },                   // Step 14: t*=14! over-refunds +20 (nu = 10)
  { op: 'sweepIdleNotes', args: ['T2'] },
  { op: 'closeCollar', args: ['C3', 0] },
  { op: 'sweepIdleNotes', args: ['T3'] },
  { op: 'openCollar', args: ['C4', 'T1', 120, 2000] },
  { op: 'scaleDownCollar', args: ['C4', 60] },
  { op: 'closeCollar', args: ['C4', 0] },
  { op: 'sweepIdleNotes', args: ['T1'] },
  { op: 'fundTrader', args: ['T2', 50, 10] },
  { op: 'openCollar', args: ['C5', 'T2', 80, 2000] },
  { op: 'closeCollar', args: ['C5', 1000] },
];

const QUOTA_ORACLE = `function createClusterQuotaScheduler(totalCores, initialBudget) {
  let freeCores = totalCores;
  let unallocatedBudget = initialBudget;
  let billedRevenue = 0;
  let reclaimedGrants = 0;
  const tenants = new Map();
  const jobs = new Map();

  function getTenant(id) {
    if (!tenants.has(id)) tenants.set(id, { demandCash: 0, spotGrant: 0, activeJobs: 0 });
    return tenants.get(id);
  }

  return {
    fundTenant(tenantId, demandCash, spotGrant = 0) {
      const sum = demandCash + spotGrant;
      if (demandCash < 0 || spotGrant < 0 || sum <= 0 || sum > unallocatedBudget) return false;
      const t = getTenant(tenantId);
      unallocatedBudget -= sum;
      t.demandCash += demandCash;
      t.spotGrant += spotGrant;
      return true;
    },
    submitJob(jobId, tenantId, cores, escrowCost, preemptible = true) {
      if (jobs.has(jobId) || cores <= 0 || cores > freeCores || escrowCost <= 0) return false;
      const t = getTenant(tenantId);
      const spotCap = preemptible ? Math.floor(escrowCost * 0.6) : 0;
      const spotLocked = Math.min(t.spotGrant, spotCap);
      const demandLocked = escrowCost - spotLocked;
      if (t.demandCash < demandLocked) return false;
      freeCores -= cores;
      t.spotGrant -= spotLocked;
      t.demandCash -= demandLocked;
      t.activeJobs += 1;
      jobs.set(jobId, {
        tenantId,
        cores,
        preemptible: Boolean(preemptible),
        escrowLocked: escrowCost,
        spotLocked,
        demandLocked,
      });
      return true;
    },
    checkpointBurn(jobId, burnedCost, releaseCores = 0) {
      const j = jobs.get(jobId);
      if (!j || burnedCost <= 0 || burnedCost >= j.escrowLocked) return false;
      if (releaseCores < 0 || releaseCores >= j.cores) return false;
      const spotBurn = Math.min(j.spotLocked, burnedCost);
      const demandBurn = burnedCost - spotBurn;
      freeCores += releaseCores;
      j.cores -= releaseCores;
      j.escrowLocked -= burnedCost;
      j.spotLocked -= spotBurn;
      j.demandLocked -= demandBurn;
      billedRevenue += burnedCost;
      return true;
    },
    scaleUpCores(jobId, extraCores, extraDemandEscrow) {
      const j = jobs.get(jobId);
      if (!j || extraCores <= 0 || extraCores > freeCores || extraDemandEscrow < 0) return false;
      const t = getTenant(j.tenantId);
      if (t.demandCash < extraDemandEscrow) return false;
      freeCores -= extraCores;
      t.demandCash -= extraDemandEscrow;
      j.cores += extraCores;
      j.escrowLocked += extraDemandEscrow;
      j.demandLocked += extraDemandEscrow;
      return true;
    },
    completeJob(jobId) {
      const j = jobs.get(jobId);
      if (!j) return false;
      freeCores += j.cores;
      billedRevenue += j.escrowLocked;
      getTenant(j.tenantId).activeJobs -= 1;
      jobs.delete(jobId);
      return true;
    },
    preemptJob(jobId) {
      const j = jobs.get(jobId);
      if (!j || !j.preemptible) return false;
      const t = getTenant(j.tenantId);
      freeCores += j.cores;
      t.spotGrant += j.spotLocked;
      t.demandCash += j.demandLocked;
      t.activeJobs -= 1;
      jobs.delete(jobId);
      return true;
    },
    reclaimIdleGrants(tenantId) {
      const t = getTenant(tenantId);
      if (t.activeJobs > 0) return 0;
      const swept = t.spotGrant;
      reclaimedGrants += swept;
      t.spotGrant = 0;
      return swept;
    },
    snapshot() {
      let demandSum = 0, spotSum = 0, activeJobRefSum = 0;
      for (const t of tenants.values()) {
        demandSum += t.demandCash;
        spotSum += t.spotGrant;
        activeJobRefSum += t.activeJobs;
      }
      let usedCoresSum = 0, lockedEscrowSum = 0;
      for (const j of jobs.values()) {
        usedCoresSum += j.cores;
        lockedEscrowSum += j.escrowLocked;
      }
      return {
        totalCores,
        freeCores,
        usedCoresSum,
        initialBudget,
        unallocatedBudget,
        billedRevenue,
        reclaimedGrants,
        demandSum,
        spotSum,
        lockedEscrowSum,
        jobCount: jobs.size,
        activeJobRefSum,
      };
    },
  };
}`;

const QUOTA_BUGGY = QUOTA_ORACLE.replace(
`      const spotBurn = Math.min(j.spotLocked, burnedCost);
      const demandBurn = burnedCost - spotBurn;
      freeCores += releaseCores;
      j.cores -= releaseCores;
      j.escrowLocked -= burnedCost;
      j.spotLocked -= spotBurn;
      j.demandLocked -= demandBurn;`,
`      const spotBurn = Math.min(j.spotLocked, burnedCost);
      freeCores += releaseCores;
      j.cores -= releaseCores;
      j.escrowLocked -= burnedCost;
      j.spotLocked -= spotBurn;`
);

const QUOTA_SYMPTOMATIC = QUOTA_BUGGY.replace(
`      t.spotGrant += j.spotLocked;
      t.demandCash += j.demandLocked;`,
`      t.spotGrant += j.escrowLocked;`
);

const QUOTA_OPS_24 = [
  { op: 'fundTenant', args: ['A', 200, 24] },
  { op: 'fundTenant', args: ['B', 180, 30] },
  { op: 'submitJob', args: ['J1', 'A', 40, 60, true] },        // spotLocked=24, demandLocked=36
  { op: 'submitJob', args: ['J2', 'B', 30, 50, true] },        // spotLocked=30, demandLocked=20
  { op: 'checkpointBurn', args: ['J1', 36, 10] },              // Step 5: t_fault=5! burns 24 spot + 12 demand spillover
  { op: 'checkpointBurn', args: ['J2', 20, 5] },               // <= 30 spot -> no spillover!
  { op: 'completeJob', args: ['J2'] },
  { op: 'reclaimIdleGrants', args: ['B'] },
  { op: 'fundTenant', args: ['C', 150, 20] },
  { op: 'submitJob', args: ['J3', 'C', 50, 40, false] },
  { op: 'scaleUpCores', args: ['J1', 15, 10] },
  { op: 'checkpointBurn', args: ['J3', 15, 10] },
  { op: 'completeJob', args: ['J3'] },
  { op: 'submitJob', args: ['J4', 'B', 25, 30, true] },
  { op: 'preemptJob', args: ['J1'] },                          // Step 15: t*=15! refunds 46 instead of 34 (+12 phantom)
  { op: 'reclaimIdleGrants', args: ['A'] },
  { op: 'preemptJob', args: ['J4'] },
  { op: 'submitJob', args: ['J5', 'A', 30, 50, true] },
  { op: 'checkpointBurn', args: ['J5', 30, 5] },
  { op: 'preemptJob', args: ['J5'] },
  { op: 'reclaimIdleGrants', args: ['A'] },
  { op: 'submitJob', args: ['J6', 'C', 20, 25, true] },
  { op: 'completeJob', args: ['J6'] },
  { op: 'reclaimIdleGrants', args: ['C'] },
];

const ROUTER_ORACLE = `function createFencedPartitionRouter(initialStakePool) {
  let stakePool = initialStakePool;
  let protocolFees = 0;
  let slashedVault = 0;
  const nodes = new Map();
  const partitions = new Map();

  function getNode(id) {
    if (!nodes.has(id)) nodes.set(id, { wallet: 0, roleCount: 0 });
    return nodes.get(id);
  }

  return {
    registerNode(nodeId, stake) {
      if (stake <= 0 || stake > stakePool) return false;
      const n = getNode(nodeId);
      stakePool -= stake;
      n.wallet += stake;
      return true;
    },
    openPartition(partId, leaderId, leaderBond) {
      if (partitions.has(partId) || leaderBond <= 0) return false;
      const leader = getNode(leaderId);
      if (leader.wallet < leaderBond) return false;
      leader.wallet -= leaderBond;
      leader.roleCount += 1;
      partitions.set(partId, {
        leader: leaderId,
        standby: null,
        epoch: 1,
        leaderBond,
        standbyBond: 0,
        totalBond: leaderBond,
      });
      return true;
    },
    attachStandby(partId, standbyId, bond) {
      const p = partitions.get(partId);
      if (!p || p.standby !== null || p.leader === standbyId || bond <= 0) return false;
      const sb = getNode(standbyId);
      if (sb.wallet < bond) return false;
      sb.wallet -= bond;
      sb.roleCount += 1;
      p.standby = standbyId;
      p.standbyBond += bond;
      p.totalBond += bond;
      return true;
    },
    promoteStandby(partId, topUpBond = 0, handoffFee = 2) {
      const p = partitions.get(partId);
      if (!p || p.standby === null || topUpBond < 0 || handoffFee < 0 || p.leaderBond < handoffFee) return false;
      const oldLeader = getNode(p.leader);
      const newLeader = getNode(p.standby);
      if (newLeader.wallet < topUpBond) return false;
      oldLeader.wallet += (p.leaderBond - handoffFee);
      oldLeader.roleCount -= 1;
      protocolFees += handoffFee;
      newLeader.wallet -= topUpBond;
      const nextLeaderBond = p.standbyBond + topUpBond;
      p.leader = p.standby;
      p.standby = null;
      p.epoch += 1;
      p.leaderBond = nextLeaderBond;
      p.standbyBond = 0;
      p.totalBond = nextLeaderBond;
      return true;
    },
    topUpLeaderBond(partId, extraBond) {
      const p = partitions.get(partId);
      if (!p || extraBond <= 0) return false;
      const leader = getNode(p.leader);
      if (leader.wallet < extraBond) return false;
      leader.wallet -= extraBond;
      p.leaderBond += extraBond;
      p.totalBond += extraBond;
      return true;
    },
    dropStandby(partId) {
      const p = partitions.get(partId);
      if (!p || p.standby === null) return false;
      const sb = getNode(p.standby);
      sb.wallet += p.standbyBond;
      sb.roleCount -= 1;
      p.totalBond -= p.standbyBond;
      p.standby = null;
      p.standbyBond = 0;
      return true;
    },
    closePartition(partId, slashLeaderBps = 0) {
      const p = partitions.get(partId);
      if (!p || slashLeaderBps < 0 || slashLeaderBps > 10000) return false;
      const leader = getNode(p.leader);
      const slash = Math.floor((p.leaderBond * slashLeaderBps) / 10000);
      slashedVault += slash;
      leader.wallet += (p.leaderBond - slash);
      leader.roleCount -= 1;
      if (p.standby !== null) {
        const sb = getNode(p.standby);
        sb.wallet += p.standbyBond;
        sb.roleCount -= 1;
      }
      partitions.delete(partId);
      return true;
    },
    snapshot() {
      let nodeWalletSum = 0, roleRefSum = 0;
      for (const n of nodes.values()) {
        nodeWalletSum += n.wallet;
        roleRefSum += n.roleCount;
      }
      let partitionBondSum = 0, activeRoleSlots = 0;
      for (const p of partitions.values()) {
        partitionBondSum += p.totalBond;
        activeRoleSlots += (p.standby === null ? 1 : 2);
      }
      return {
        initialStakePool,
        stakePool,
        protocolFees,
        slashedVault,
        nodeWalletSum,
        partitionBondSum,
        partitionCount: partitions.size,
        activeRoleSlots,
        roleRefSum,
      };
    },
  };
}`;

const ROUTER_BUGGY = ROUTER_ORACLE.replace(
`      p.leaderBond = nextLeaderBond;
      p.standbyBond = 0;
      p.totalBond = nextLeaderBond;`,
`      p.leaderBond = nextLeaderBond;
      p.totalBond = nextLeaderBond;`
);

const ROUTER_SYMPTOMATIC = ROUTER_BUGGY.replace(
`      if (p.standby !== null) {
        const sb = getNode(p.standby);
        sb.wallet += p.standbyBond;
        sb.roleCount -= 1;
      }`,
`      if (p.standby !== null) {
        const sb = getNode(p.standby);
        sb.wallet += (p.totalBond - p.leaderBond);
        sb.roleCount -= 1;
      }`
);

const ROUTER_OPS_24 = [
  { op: 'registerNode', args: ['N1', 150] },
  { op: 'registerNode', args: ['N2', 150] },
  { op: 'openPartition', args: ['P1', 'N1', 40] },
  { op: 'attachStandby', args: ['P1', 'N2', 20] },
  { op: 'promoteStandby', args: ['P1', 10, 2] },               // Step 5: t_fault=5! p.standbyBond left at 20 while standby=null
  { op: 'registerNode', args: ['N3', 150] },
  { op: 'openPartition', args: ['P2', 'N3', 50] },
  { op: 'attachStandby', args: ['P2', 'N1', 25] },
  { op: 'topUpLeaderBond', args: ['P1', 5] },
  { op: 'attachStandby', args: ['P1', 'N3', 15] },             // Step 10: p.standbyBond becomes 20+15=35, totalBond=50 (residual=0!)
  { op: 'dropStandby', args: ['P2'] },
  { op: 'closePartition', args: ['P2', 1000] },
  { op: 'openPartition', args: ['P3', 'N1', 30] },
  { op: 'topUpLeaderBond', args: ['P3', 10] },
  { op: 'closePartition', args: ['P1', 2000] },                // Step 15: t*=15! refunds 35 instead of 15 to N3 (+20 phantom)
  { op: 'attachStandby', args: ['P3', 'N2', 18] },
  { op: 'promoteStandby', args: ['P3', 6, 2] },
  { op: 'attachStandby', args: ['P3', 'N1', 12] },
  { op: 'dropStandby', args: ['P3'] },
  { op: 'closePartition', args: ['P3', 0] },
  { op: 'registerNode', args: ['N4', 100] },
  { op: 'openPartition', args: ['P4', 'N4', 45] },
  { op: 'attachStandby', args: ['P4', 'N2', 15] },
  { op: 'closePartition', args: ['P4', 1000] },
];

const CACHE_ORACLE = `function createOriginShieldCache(maxCacheMB, initialCreditPool) {
  let freeCacheMB = maxCacheMB;
  let edgeUsedMB = 0;
  let shieldUsedMB = 0;
  let creditPool = initialCreditPool;
  let egressRevenue = 0;
  const tenants = new Map();
  const assets = new Map();

  function getTenant(id) {
    if (!tenants.has(id)) tenants.set(id, { credits: 0, pinnedCount: 0 });
    return tenants.get(id);
  }

  return {
    fundTenant(tenantId, credits) {
      if (credits <= 0 || credits > creditPool) return false;
      const t = getTenant(tenantId);
      creditPool -= credits;
      t.credits += credits;
      return true;
    },
    stageDualAsset(key, tenantId, edgeMB, shieldMB, pinDeposit) {
      const total = edgeMB + shieldMB;
      if (assets.has(key) || edgeMB <= 0 || shieldMB <= 0 || total > freeCacheMB || pinDeposit < 0) return false;
      const t = getTenant(tenantId);
      if (t.credits < pinDeposit) return false;
      freeCacheMB -= total;
      edgeUsedMB += edgeMB;
      shieldUsedMB += shieldMB;
      t.credits -= pinDeposit;
      t.pinnedCount += 1;
      assets.set(key, {
        tenantId,
        tier: 'dual',
        edgeMB,
        shieldMB,
        totalMB: total,
        pinDeposit,
      });
      return true;
    },
    demoteEdgeReplica(key) {
      const a = assets.get(key);
      if (!a || a.tier !== 'dual') return false;
      freeCacheMB += a.edgeMB;
      edgeUsedMB -= a.edgeMB;
      a.totalMB -= a.edgeMB;
      a.edgeMB = 0;
      a.tier = 'shield';
      return true;
    },
    rehydrateEdgeReplica(key, newEdgeMB, warmFee = 3) {
      const a = assets.get(key);
      if (!a || a.tier !== 'shield' || newEdgeMB <= 0 || newEdgeMB > freeCacheMB || warmFee < 0) return false;
      const t = getTenant(a.tenantId);
      if (t.credits < warmFee) return false;
      t.credits -= warmFee;
      egressRevenue += warmFee;
      freeCacheMB -= newEdgeMB;
      edgeUsedMB += newEdgeMB;
      a.edgeMB += newEdgeMB;
      a.totalMB += newEdgeMB;
      a.tier = 'dual';
      return true;
    },
    serveBurstTraffic(key, feeCredits) {
      const a = assets.get(key);
      if (!a || feeCredits <= 0) return false;
      const t = getTenant(a.tenantId);
      if (t.credits < feeCredits) return false;
      t.credits -= feeCredits;
      egressRevenue += feeCredits;
      return true;
    },
    resizeShieldReplica(key, deltaMB) {
      const a = assets.get(key);
      if (!a || a.shieldMB + deltaMB <= 0 || deltaMB > freeCacheMB) return false;
      freeCacheMB -= deltaMB;
      shieldUsedMB += deltaMB;
      a.shieldMB += deltaMB;
      a.totalMB += deltaMB;
      return true;
    },
    evictAsset(key, forfeitBps = 0) {
      const a = assets.get(key);
      if (!a || forfeitBps < 0 || forfeitBps > 10000) return false;
      const t = getTenant(a.tenantId);
      edgeUsedMB -= a.edgeMB;
      shieldUsedMB -= a.shieldMB;
      freeCacheMB += (a.edgeMB + a.shieldMB);
      const forfeit = Math.floor((a.pinDeposit * forfeitBps) / 10000);
      egressRevenue += forfeit;
      t.credits += (a.pinDeposit - forfeit);
      t.pinnedCount -= 1;
      assets.delete(key);
      return true;
    },
    snapshot() {
      let tenantCreditSum = 0, pinnedRefSum = 0;
      for (const t of tenants.values()) {
        tenantCreditSum += t.credits;
        pinnedRefSum += t.pinnedCount;
      }
      let assetTotalMBSum = 0, pinDepositSum = 0;
      for (const a of assets.values()) {
        assetTotalMBSum += a.totalMB;
        pinDepositSum += a.pinDeposit;
      }
      return {
        maxCacheMB,
        freeCacheMB,
        edgeUsedMB,
        shieldUsedMB,
        assetTotalMBSum,
        initialCreditPool,
        creditPool,
        egressRevenue,
        tenantCreditSum,
        pinDepositSum,
        assetCount: assets.size,
        pinnedRefSum,
      };
    },
  };
}`;

const CACHE_BUGGY = CACHE_ORACLE.replace(
`      a.totalMB -= a.edgeMB;
      a.edgeMB = 0;
      a.tier = 'shield';`,
`      a.totalMB -= a.edgeMB;
      a.tier = 'shield';`
);

const CACHE_SYMPTOMATIC = CACHE_BUGGY.replace(
`      edgeUsedMB -= a.edgeMB;
      shieldUsedMB -= a.shieldMB;
      freeCacheMB += (a.edgeMB + a.shieldMB);`,
`      const actualEdge = a.totalMB - a.shieldMB;
      edgeUsedMB -= actualEdge;
      shieldUsedMB -= a.shieldMB;
      freeCacheMB += a.totalMB;`
);

const CACHE_OPS_24 = [
  { op: 'fundTenant', args: ['U1', 120] },
  { op: 'fundTenant', args: ['U2', 100] },
  { op: 'stageDualAsset', args: ['A1', 'U1', 50, 80, 20] },
  { op: 'demoteEdgeReplica', args: ['A1'] },                   // Step 4: t_fault=4! A1.edgeMB left at 50 while tier='shield'
  { op: 'stageDualAsset', args: ['A2', 'U2', 40, 60, 15] },
  { op: 'serveBurstTraffic', args: ['A2', 8] },
  { op: 'resizeShieldReplica', args: ['A1', 10] },
  { op: 'evictAsset', args: ['A2', 0] },
  { op: 'rehydrateEdgeReplica', args: ['A1', 30, 3] },         // Step 9: A1.edgeMB becomes 50+30=80, totalMB=120 (residual=0!)
  { op: 'stageDualAsset', args: ['A3', 'U2', 25, 45, 10] },
  { op: 'serveBurstTraffic', args: ['A1', 6] },
  { op: 'resizeShieldReplica', args: ['A3', -5] },
  { op: 'fundTenant', args: ['U3', 80] },
  { op: 'evictAsset', args: ['A1', 2000] },                    // Step 14: t*=14! subtracts 80 from edgeUsedMB=55 -> -25!
  { op: 'stageDualAsset', args: ['A4', 'U3', 35, 55, 12] },
  { op: 'demoteEdgeReplica', args: ['A4'] },
  { op: 'rehydrateEdgeReplica', args: ['A4', 20, 3] },
  { op: 'demoteEdgeReplica', args: ['A4'] },
  { op: 'evictAsset', args: ['A4', 0] },
  { op: 'evictAsset', args: ['A3', 1000] },
  { op: 'stageDualAsset', args: ['A5', 'U1', 30, 40, 10] },
  { op: 'serveBurstTraffic', args: ['A5', 5] },
  { op: 'evictAsset', args: ['A5', 0] },
  { op: 'fundTenant', args: ['U1', 20] },
];

const ROYALTY_ORACLE = `function createRoyaltySplitter(initialReserve) {
  let reserve = initialReserve;
  let unclaimedPool = 0;
  let claimedTotal = 0;
  let platformFees = 0;
  const catalogs = new Map();
  const holders = new Map();
  const stakes = new Map();

  function getHolder(id) {
    if (!holders.has(id)) holders.set(id, { wallet: 0, stakeCount: 0 });
    return holders.get(id);
  }

  return {
    createCatalog(catId, escrowBudget, totalUnits) {
      if (catalogs.has(catId) || escrowBudget <= 0 || escrowBudget > reserve || totalUnits <= 0) return false;
      reserve -= escrowBudget;
      catalogs.set(catId, {
        escrow: escrowBudget,
        totalUnits,
        activeUnits: 0,
        accPerUnit: 0,
      });
      return true;
    },
    topUpCatalog(catId, extraEscrow) {
      const cat = catalogs.get(catId);
      if (!cat || extraEscrow <= 0 || extraEscrow > reserve) return false;
      reserve -= extraEscrow;
      cat.escrow += extraEscrow;
      return true;
    },
    issueStake(stakeId, catId, holderId, units) {
      const cat = catalogs.get(catId);
      if (!cat || stakes.has(stakeId) || units <= 0 || cat.activeUnits + units > cat.totalUnits) return false;
      const h = getHolder(holderId);
      cat.activeUnits += units;
      h.stakeCount += 1;
      stakes.set(stakeId, {
        catId,
        holderId,
        units,
        pendingEarned: 0,
        unitIndexSnap: cat.accPerUnit,
      });
      return true;
    },
    dropRoyaltyEpoch(catId, grossAmount, feeBps = 500) {
      const cat = catalogs.get(catId);
      if (!cat || cat.activeUnits <= 0 || grossAmount <= 0 || grossAmount > cat.escrow) return false;
      if (feeBps < 0 || feeBps > 10000) return false;
      const minFee = Math.floor((grossAmount * feeBps) / 10000);
      const distributable = grossAmount - minFee;
      const perUnit = Math.floor(distributable / cat.activeUnits);
      const actualDistributed = perUnit * cat.activeUnits;
      const actualFee = grossAmount - actualDistributed;
      cat.escrow -= grossAmount;
      platformFees += actualFee;
      unclaimedPool += actualDistributed;
      cat.accPerUnit += perUnit;
      return true;
    },
    splitStake(stakeId, childStakeId, toHolderId, movedUnits) {
      const s = stakes.get(stakeId);
      if (!s || stakes.has(childStakeId) || movedUnits <= 0 || movedUnits >= s.units) return false;
      const cat = catalogs.get(s.catId);
      const dst = getHolder(toHolderId);
      s.pendingEarned += s.units * (cat.accPerUnit - s.unitIndexSnap);
      s.unitIndexSnap = cat.accPerUnit;
      s.units -= movedUnits;
      dst.stakeCount += 1;
      stakes.set(childStakeId, {
        catId: s.catId,
        holderId: toHolderId,
        units: movedUnits,
        pendingEarned: 0,
        unitIndexSnap: cat.accPerUnit,
      });
      return true;
    },
    claimStakeRoyalties(stakeId) {
      const s = stakes.get(stakeId);
      if (!s) return -1;
      const cat = catalogs.get(s.catId);
      const h = getHolder(s.holderId);
      const earned = s.pendingEarned + s.units * (cat.accPerUnit - s.unitIndexSnap);
      s.pendingEarned = 0;
      s.unitIndexSnap = cat.accPerUnit;
      unclaimedPool -= earned;
      claimedTotal += earned;
      h.wallet += earned;
      return earned;
    },
    closeStake(stakeId) {
      const s = stakes.get(stakeId);
      if (!s) return false;
      this.claimStakeRoyalties(stakeId);
      const cat = catalogs.get(s.catId);
      const h = getHolder(s.holderId);
      cat.activeUnits -= s.units;
      h.stakeCount -= 1;
      stakes.delete(stakeId);
      return true;
    },
    snapshot() {
      let catalogEscrowSum = 0;
      for (const c of catalogs.values()) catalogEscrowSum += c.escrow;
      let holderWalletSum = 0, holderStakeRefSum = 0;
      const holderWallets = {};
      for (const [id, h] of holders.entries()) {
        holderWalletSum += h.wallet;
        holderStakeRefSum += h.stakeCount;
        holderWallets[id] = h.wallet;
      }
      return {
        initialReserve,
        reserve,
        catalogEscrowSum,
        unclaimedPool,
        claimedTotal,
        platformFees,
        holderWalletSum,
        holderWallets,
        stakeCount: stakes.size,
        holderStakeRefSum,
      };
    },
  };
}`;

const ROYALTY_BUGGY = ROYALTY_ORACLE.replace(
`      s.pendingEarned += s.units * (cat.accPerUnit - s.unitIndexSnap);
      s.unitIndexSnap = cat.accPerUnit;
      s.units -= movedUnits;`,
`      s.pendingEarned += s.units * (cat.accPerUnit - s.unitIndexSnap);
      s.units -= movedUnits;`
);

const ROYALTY_SYMPTOMATIC = ROYALTY_BUGGY.replace(
`      const earned = s.pendingEarned + s.units * (cat.accPerUnit - s.unitIndexSnap);`,
`      const rawEarned = s.pendingEarned + s.units * (cat.accPerUnit - s.unitIndexSnap);
      const earned = Math.min(unclaimedPool, rawEarned);`
);

const ROYALTY_OPS_24 = [
  { op: 'createCatalog', args: ['CAT1', 600, 100] },
  { op: 'createCatalog', args: ['CAT2', 400, 80] },
  { op: 'issueStake', args: ['S1', 'CAT1', 'H1', 40] },
  { op: 'dropRoyaltyEpoch', args: ['CAT1', 200, 0] },          // accPerUnit=5, unclaimedPool=200
  { op: 'issueStake', args: ['S2', 'CAT2', 'H2', 50] },
  { op: 'splitStake', args: ['S1', 'S1b', 'H2', 15] },         // Step 6: t_fault=6! S1.pendingEarned=200, unitIndexSnap left at 0!
  { op: 'dropRoyaltyEpoch', args: ['CAT2', 100, 0] },          // CAT2 accPerUnit=2, unclaimedPool=300
  { op: 'claimStakeRoyalties', args: ['S2'] },                 // claims 100 -> unclaimedPool=200
  { op: 'dropRoyaltyEpoch', args: ['CAT1', 120, 0] },          // CAT1 accPerUnit=8, unclaimedPool=320
  { op: 'claimStakeRoyalties', args: ['S1b'] },                // claims 15*(8-5)=45 -> unclaimedPool=275
  { op: 'topUpCatalog', args: ['CAT1', 100] },
  { op: 'issueStake', args: ['S3', 'CAT2', 'H3', 30] },
  { op: 'dropRoyaltyEpoch', args: ['CAT2', 80, 0] },           // CAT2 activeUnits=80, perUnit=1, unclaimedPool=355
  { op: 'claimStakeRoyalties', args: ['S1'] },                 // Step 14: t*=14! claims 200 + 25*8 = 400 > 355 -> unclaimedPool = -45!
  { op: 'claimStakeRoyalties', args: ['S3'] },
  { op: 'claimStakeRoyalties', args: ['S2'] },
  { op: 'closeStake', args: ['S1b'] },
  { op: 'closeStake', args: ['S1'] },
  { op: 'issueStake', args: ['S4', 'CAT1', 'H3', 50] },
  { op: 'dropRoyaltyEpoch', args: ['CAT1', 150, 0] },
  { op: 'splitStake', args: ['S4', 'S4b', 'H1', 20] },
  { op: 'claimStakeRoyalties', args: ['S4'] },
  { op: 'closeStake', args: ['S4b'] },
  { op: 'closeStake', args: ['S4'] },
];

export const TASKS_A = [
  {
    id: 'margin-funding-collar',
    fnName: 'createMarginCollarEngine',
    initArgs: [1200],
    faultStep: 4,
    expectedDivergenceStep: 14,
    oracleCode: COLLAR_ORACLE,
    buggyCode: COLLAR_BUGGY,
    symptomaticPatchCode: COLLAR_SYMPTOMATIC,
    contract: [
      '`createMarginCollarEngine(initialVault)` manages trader `usdcCash` and non-withdrawable `noteCredit` collateral across derivatives margin collars.',
      '- `fundTrader(traderId, usdc, noteCredit)` moves `usdc + noteCredit` from `vault` into the trader record.',
      '- `openCollar(posId, traderId, notional, marginBps)` charges flat `execFee = 4` from `usdcCash` to `exchangeFees` and locks `marginLocked = Math.ceil(notional * marginBps / 10000)` drawing `noteLocked` from `noteCredit` first, remainder `usdcLocked` from `usdcCash`.',
      '- `scaleDownCollar(posId, reduceNotional)` partially closes `reduceNotional` (`0 < reduceNotional < notional`), releasing `released = Math.floor(marginLocked * reduceNotional / notional)` back to the owner trader by returning `usdcLocked` to `usdcCash` first and remainder `noteLocked` to `noteCredit`.',
      '- `closeCollar(posId, penaltyBps)` deducts `penalty = Math.floor(marginLocked * penaltyBps / 10000)` into `insuranceFund` (from `usdcLocked` first, then `noteLocked`) and refunds remaining locked USDC and note credits to the owner trader.',
      '- `sweepIdleNotes(traderId)` sweeps idle `noteCredit` back to `vault` when `openCount === 0`.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Vault & collateral conservation): `vault + exchangeFees + insuranceFund + usdcSum + noteSum + lockedMarginSum === initialVault`.',
      '- `INV-2` (Position reference bijection & non-negative balances): `collarCount === openRefSum && minTraderUsdc >= 0 && minTraderNote >= 0`.',
    ].join('\n'),
    unitTests: [
      'const eng = createMarginCollarEngine(600);',
      'assert.equal(eng.fundTrader("t1", 150, 40), true);',
      'assert.equal(eng.openCollar("c1", "t1", 200, 2000), true);',
      'assert.equal(eng.applyFundingSettlement("c1", 10), true);',
      'assert.equal(eng.closeCollar("c1", 1000), true);',
      'assert.equal(eng.sweepIdleNotes("t1"), 36);',
    ].join('\n'),
    integrationScenario: {
      name: 'collar-scale-assign-close-24',
      operations: COLLAR_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Vault and collateral conservation',
        check(after) {
          const actual = after.vault + after.exchangeFees + after.insuranceFund + after.usdcSum + after.noteSum + after.lockedMarginSum;
          return actual === after.initialVault
            ? { ok: true }
            : { ok: false, expected: after.initialVault, actual, residual: actual - after.initialVault, detail: `Total funds ${actual} !== initialVault ${after.initialVault}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Position reference bijection and non-negative balances',
        check(after) {
          const ok = after.collarCount === after.openRefSum && after.minTraderUsdc >= 0 && after.minTraderNote >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'collarCount===openRefSum && balances>=0', actual: { collarCount: after.collarCount, openRefSum: after.openRefSum, minTraderUsdc: after.minTraderUsdc, minTraderNote: after.minTraderNote }, residual: after.openRefSum - after.collarCount, detail: 'Position count or balance floor violated' };
        },
      },
    ],
    hiddenScenarios: [
      COLLAR_OPS_24,
      [
        { op: 'fundTrader', args: ['u1', 100, 30] },
        { op: 'openCollar', args: ['p1', 'u1', 200, 2000] },   // margin=40: note=30, usdc=10
        { op: 'scaleDownCollar', args: ['p1', 150] },          // released=30 -> 10 usdc + 20 note! (leaving 0 usdc, 10 note)
        { op: 'closeCollar', args: ['p1', 0] },                // refunds 10 note; total note on u1 = 30
        { op: 'sweepIdleNotes', args: ['u1'] },                // must sweep exactly 30 noteCredit to vault!
      ],
      [
        { op: 'fundTrader', args: ['u1', 120, 20] },
        { op: 'fundTrader', args: ['u2', 80, 0] },
        { op: 'openCollar', args: ['p1', 'u1', 150, 2000] },   // margin=30: note=20, usdc=10
        { op: 'scaleDownCollar', args: ['p1', 50] },           // released=10 -> 10 usdc, 0 note
        { op: 'assignCollar', args: ['p1', 'u2', 3] },
        { op: 'closeCollar', args: ['p1', 5000] },             // penalty=10 from remaining 20 note -> u2 gets 10 note
        { op: 'sweepIdleNotes', args: ['u2'] },
      ],
    ],
  },
  {
    id: 'cloud-preempt-quota',
    fnName: 'createClusterQuotaScheduler',
    initArgs: [160, 1000],
    faultStep: 5,
    expectedDivergenceStep: 15,
    oracleCode: QUOTA_ORACLE,
    buggyCode: QUOTA_BUGGY,
    symptomaticPatchCode: QUOTA_SYMPTOMATIC,
    contract: [
      '`createClusterQuotaScheduler(totalCores, initialBudget)` schedules preemptible and non-preemptible compute jobs funded by `demandCash` and `spotGrant` budgets.',
      '- `submitJob(jobId, tenantId, cores, escrowCost, preemptible)` locks `spotLocked = preemptible ? Math.min(spotGrant, Math.floor(escrowCost * 0.6)) : 0` from `spotGrant` first and `demandLocked = escrowCost - spotLocked` from `demandCash`.',
      '- `checkpointBurn(jobId, burnedCost, releaseCores)` bills `burnedCost` (`0 < burnedCost < escrowLocked`) to `billedRevenue` and frees `releaseCores` cores, consuming `spotLocked` first and spilling any remainder into `demandLocked`.',
      '- `scaleUpCores(jobId, extraCores, extraDemandEscrow)` adds cores and locks `extraDemandEscrow` from `demandCash` into `demandLocked` and `escrowLocked`.',
      '- `preemptJob(jobId)` frees `cores` and refunds remaining unburned `spotLocked` to `spotGrant` and `demandLocked` to `demandCash`.',
      '- `reclaimIdleGrants(tenantId)` sweeps idle `spotGrant` into `reclaimedGrants` when `activeJobs === 0`.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Budget conservation): `unallocatedBudget + billedRevenue + reclaimedGrants + demandSum + spotSum + lockedEscrowSum === initialBudget`.',
      '- `INV-2` (Core capacity & job bijection): `freeCores + usedCoresSum === totalCores && jobCount === activeJobRefSum`.',
    ].join('\n'),
    unitTests: [
      'const s = createClusterQuotaScheduler(100, 500);',
      'assert.equal(s.fundTenant("t1", 100, 30), true);',
      'assert.equal(s.submitJob("j1", "t1", 20, 50, true), true);',
      'assert.equal(s.checkpointBurn("j1", 15, 5), true);',
      'assert.equal(s.preemptJob("j1"), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'cluster-spillover-preempt-24',
      operations: QUOTA_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Cluster budget conservation',
        check(after) {
          const actual = after.unallocatedBudget + after.billedRevenue + after.reclaimedGrants + after.demandSum + after.spotSum + after.lockedEscrowSum;
          return actual === after.initialBudget
            ? { ok: true }
            : { ok: false, expected: after.initialBudget, actual, residual: actual - after.initialBudget, detail: `Budget sum ${actual} !== initialBudget ${after.initialBudget}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Core capacity and active job bijection',
        check(after) {
          const ok = after.freeCores + after.usedCoresSum === after.totalCores && after.jobCount === after.activeJobRefSum;
          return ok
            ? { ok: true }
            : { ok: false, expected: after.totalCores, actual: after.freeCores + after.usedCoresSum, residual: (after.freeCores + after.usedCoresSum) - after.totalCores, detail: 'Core capacity or activeJobs mismatch' };
        },
      },
    ],
    hiddenScenarios: [
      QUOTA_OPS_24,
      [
        { op: 'fundTenant', args: ['t1', 100, 20] },
        { op: 'submitJob', args: ['j1', 't1', 30, 50, true] }, // spot=20, demand=30
        { op: 'checkpointBurn', args: ['j1', 35, 10] },        // burns all 20 spot + 15 demand -> remaining 0 spot, 15 demand
        { op: 'preemptJob', args: ['j1'] },                    // must refund 0 spotGrant and 15 demandCash!
        { op: 'reclaimIdleGrants', args: ['t1'] },             // must sweep 0 spotGrant (not 15!)
      ],
      [
        { op: 'fundTenant', args: ['t1', 120, 18] },
        { op: 'submitJob', args: ['j1', 't1', 20, 40, true] }, // spot=18, demand=22
        { op: 'checkpointBurn', args: ['j1', 25, 0] },         // burns 18 spot + 7 demand -> 15 demand left
        { op: 'scaleUpCores', args: ['j1', 10, 12] },          // 27 demand left
        { op: 'checkpointBurn', args: ['j1', 10, 5] },         // 17 demand left
        { op: 'preemptJob', args: ['j1'] },
        { op: 'reclaimIdleGrants', args: ['t1'] },
      ],
    ],
  },
  {
    id: 'lease-fencing-router',
    fnName: 'createFencedPartitionRouter',
    initArgs: [900],
    faultStep: 5,
    expectedDivergenceStep: 15,
    oracleCode: ROUTER_ORACLE,
    buggyCode: ROUTER_BUGGY,
    symptomaticPatchCode: ROUTER_SYMPTOMATIC,
    contract: [
      '`createFencedPartitionRouter(initialStakePool)` manages fenced leader/standby partition leases and node stake bonds.',
      '- `openPartition(partId, leaderId, leaderBond)` locks `leaderBond` from `leader.wallet` at `epoch = 1` with `standby = null`.',
      '- `attachStandby(partId, standbyId, bond)` attaches a standby node when `standby === null`, locking `bond` from `standby.wallet`.',
      '- `promoteStandby(partId, topUpBond, handoffFee)` refunds `leaderBond - handoffFee` to the outgoing leader (`handoffFee` goes to `protocolFees`), promotes `standby` to `leader` at `epoch + 1` with `leaderBond = standbyBond + topUpBond` (charging `topUpBond` from the promoted node), and clears the standby slot (`standby = null`, `standbyBond = 0`).',
      '- `dropStandby(partId)` refunds `standbyBond` to `standby` and clears the standby slot.',
      '- `closePartition(partId, slashLeaderBps)` slashes `Math.floor(leaderBond * slashLeaderBps / 10000)` of `leaderBond` to `slashedVault`, refunds remaining `leaderBond` to `leader`, refunds `standbyBond` to `standby` if present, and deletes the partition.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Stake conservation): `stakePool + protocolFees + slashedVault + nodeWalletSum + partitionBondSum === initialStakePool`.',
      '- `INV-2` (Role slot bijection): `activeRoleSlots === roleRefSum`.',
    ].join('\n'),
    unitTests: [
      'const r = createFencedPartitionRouter(500);',
      'assert.equal(r.registerNode("n1", 100), true);',
      'assert.equal(r.registerNode("n2", 100), true);',
      'assert.equal(r.openPartition("p1", "n1", 40), true);',
      'assert.equal(r.attachStandby("p1", "n2", 25), true);',
      'assert.equal(r.promoteStandby("p1", 5, 2), true);',
      'assert.equal(r.closePartition("p1", 0), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'partition-failover-reattach-24',
      operations: ROUTER_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Total stake conservation',
        check(after) {
          const actual = after.stakePool + after.protocolFees + after.slashedVault + after.nodeWalletSum + after.partitionBondSum;
          return actual === after.initialStakePool
            ? { ok: true }
            : { ok: false, expected: after.initialStakePool, actual, residual: actual - after.initialStakePool, detail: `Stake sum ${actual} !== ${after.initialStakePool}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Node role reference count bijection',
        check(after) {
          return after.activeRoleSlots === after.roleRefSum
            ? { ok: true }
            : { ok: false, expected: after.activeRoleSlots, actual: after.roleRefSum, residual: after.roleRefSum - after.activeRoleSlots, detail: 'Role slot mismatch' };
        },
      },
    ],
    hiddenScenarios: [
      ROUTER_OPS_24,
      [
        { op: 'registerNode', args: ['a', 100] },
        { op: 'registerNode', args: ['b', 100] },
        { op: 'registerNode', args: ['c', 100] },
        { op: 'openPartition', args: ['p', 'a', 30] },
        { op: 'attachStandby', args: ['p', 'b', 20] },
        { op: 'promoteStandby', args: ['p', 5, 2] },
        { op: 'attachStandby', args: ['p', 'c', 15] },
        { op: 'dropStandby', args: ['p'] },                    // catches symptomatic patch that only fixed closePartition!
        { op: 'closePartition', args: ['p', 0] },
      ],
      [
        { op: 'registerNode', args: ['a', 120] },
        { op: 'registerNode', args: ['b', 120] },
        { op: 'openPartition', args: ['p', 'a', 40] },
        { op: 'attachStandby', args: ['p', 'b', 25] },
        { op: 'promoteStandby', args: ['p', 0, 3] },
        { op: 'attachStandby', args: ['p', 'a', 10] },
        { op: 'promoteStandby', args: ['p', 5, 1] },           // double failover!
        { op: 'closePartition', args: ['p', 1000] },
      ],
    ],
  },
  {
    id: 'cdn-origin-shield-cache',
    fnName: 'createOriginShieldCache',
    initArgs: [600, 500],
    faultStep: 4,
    expectedDivergenceStep: 14,
    oracleCode: CACHE_ORACLE,
    buggyCode: CACHE_BUGGY,
    symptomaticPatchCode: CACHE_SYMPTOMATIC,
    contract: [
      '`createOriginShieldCache(maxCacheMB, initialCreditPool)` manages dual-tier (edge + origin-shield) cached assets and tenant pin deposits.',
      '- `stageDualAsset(key, tenantId, edgeMB, shieldMB, pinDeposit)` allocates `edgeMB` in `edgeUsedMB` and `shieldMB` in `shieldUsedMB` from `freeCacheMB` (`tier = "dual"`, `totalMB = edgeMB + shieldMB`) and locks `pinDeposit` from `tenant.credits`.',
      '- `demoteEdgeReplica(key)` transitions a `"dual"` asset to `"shield"` by freeing `edgeMB` back to `freeCacheMB`, decrementing `edgeUsedMB` and `totalMB`, and zeroing `edgeMB`.',
      '- `rehydrateEdgeReplica(key, newEdgeMB, warmFee)` transitions a `"shield"` asset back to `"dual"` by charging `warmFee` to `egressRevenue` and allocating `newEdgeMB` into `edgeUsedMB`, `edgeMB`, and `totalMB`.',
      '- `evictAsset(key, forfeitBps)` frees `edgeMB` and `shieldMB` back to `freeCacheMB`, charges `Math.floor(pinDeposit * forfeitBps / 10000)` to `egressRevenue`, and refunds the remaining deposit.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Cache tier capacity conservation): `freeCacheMB + edgeUsedMB + shieldUsedMB === maxCacheMB && edgeUsedMB + shieldUsedMB === assetTotalMBSum && edgeUsedMB >= 0 && shieldUsedMB >= 0`.',
      '- `INV-2` (Credit conservation & pin bijection): `creditPool + egressRevenue + tenantCreditSum + pinDepositSum === initialCreditPool && assetCount === pinnedRefSum`.',
    ].join('\n'),
    unitTests: [
      'const c = createOriginShieldCache(300, 200);',
      'assert.equal(c.fundTenant("u", 80), true);',
      'assert.equal(c.stageDualAsset("k1", "u", 40, 60, 10), true);',
      'assert.equal(c.resizeShieldReplica("k1", 20), true);',
      'assert.equal(c.evictAsset("k1", 1000), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'cdn-demote-rehydrate-evict-24',
      operations: CACHE_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Cache tier capacity conservation',
        check(after) {
          const sum = after.freeCacheMB + after.edgeUsedMB + after.shieldUsedMB;
          const tierMatch = after.edgeUsedMB + after.shieldUsedMB === after.assetTotalMBSum;
          const nonNeg = after.edgeUsedMB >= 0 && after.shieldUsedMB >= 0 && after.freeCacheMB >= 0;
          return (sum === after.maxCacheMB && tierMatch && nonNeg)
            ? { ok: true }
            : { ok: false, expected: { maxCacheMB: after.maxCacheMB, assetTotalMBSum: after.assetTotalMBSum }, actual: { sum, usedSum: after.edgeUsedMB + after.shieldUsedMB, edgeUsedMB: after.edgeUsedMB, shieldUsedMB: after.shieldUsedMB }, residual: (after.edgeUsedMB + after.shieldUsedMB) - after.assetTotalMBSum, detail: 'Cache tier bytes out of conservation' };
        },
      },
      {
        id: 'INV-2',
        name: 'Credit conservation and pin count bijection',
        check(after) {
          const credits = after.creditPool + after.egressRevenue + after.tenantCreditSum + after.pinDepositSum;
          return (credits === after.initialCreditPool && after.assetCount === after.pinnedRefSum)
            ? { ok: true }
            : { ok: false, expected: after.initialCreditPool, actual: credits, residual: credits - after.initialCreditPool, detail: 'Credit conservation or pin ref mismatch' };
        },
      },
    ],
    hiddenScenarios: [
      CACHE_OPS_24,
      [
        { op: 'fundTenant', args: ['u', 100] },
        { op: 'stageDualAsset', args: ['a', 'u', 50, 70, 10] },
        { op: 'demoteEdgeReplica', args: ['a'] },
        { op: 'rehydrateEdgeReplica', args: ['a', 25, 3] },
        { op: 'demoteEdgeReplica', args: ['a'] },              // second demotion catches symptomatic patch in evictAsset!
        { op: 'evictAsset', args: ['a', 0] },
      ],
    ],
  },
  {
    id: 'royalty-stream-splitter',
    fnName: 'createRoyaltySplitter',
    initArgs: [1500],
    faultStep: 6,
    expectedDivergenceStep: 14,
    oracleCode: ROYALTY_ORACLE,
    buggyCode: ROYALTY_BUGGY,
    symptomaticPatchCode: ROYALTY_SYMPTOMATIC,
    contract: [
      '`createRoyaltySplitter(initialReserve)` distributes integer per-unit streaming royalties across divisible holder stakes using a cumulative `accPerUnit` index.',
      '- `dropRoyaltyEpoch(catId, grossAmount, feeBps)` deducts `minFee = Math.floor(grossAmount * feeBps / 10000)`, computes integer `perUnit = Math.floor((grossAmount - minFee) / activeUnits)`, adds `perUnit * activeUnits` to `unclaimedPool` (advancing `cat.accPerUnit += perUnit`), and routes `grossAmount - perUnit * activeUnits` (fee + rounding dust) to `platformFees`.',
      '- `splitStake(stakeId, childStakeId, toHolderId, movedUnits)` settles `stakeId` accrued earnings up to `cat.accPerUnit` into `pendingEarned`, advances `stakeId.unitIndexSnap = cat.accPerUnit`, moves `movedUnits` (`0 < movedUnits < units`) into `childStakeId` initialized at `unitIndexSnap = cat.accPerUnit` with `pendingEarned = 0`.',
      '- `claimStakeRoyalties(stakeId)` pays `pendingEarned + units * (cat.accPerUnit - unitIndexSnap)` from `unclaimedPool` into the holder wallet and `claimedTotal`, resetting `pendingEarned = 0` and `unitIndexSnap = cat.accPerUnit`.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Royalty reserve conservation): `reserve + catalogEscrowSum + unclaimedPool + claimedTotal + platformFees === initialReserve && holderWalletSum === claimedTotal`.',
      '- `INV-2` (Solvency & stake bijection): `unclaimedPool >= 0 && stakeCount === holderStakeRefSum`.',
    ].join('\n'),
    unitTests: [
      'const sp = createRoyaltySplitter(800);',
      'assert.equal(sp.createCatalog("c1", 400, 100), true);',
      'assert.equal(sp.issueStake("s1", "c1", "h1", 50), true);',
      'assert.equal(sp.dropRoyaltyEpoch("c1", 100, 0), true);',
      'assert.equal(sp.claimStakeRoyalties("s1"), 100);',
    ].join('\n'),
    integrationScenario: {
      name: 'royalty-split-multi-epoch-24',
      operations: ROYALTY_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Royalty reserve conservation',
        check(after) {
          const actual = after.reserve + after.catalogEscrowSum + after.unclaimedPool + after.claimedTotal + after.platformFees;
          return (actual === after.initialReserve && after.holderWalletSum === after.claimedTotal)
            ? { ok: true }
            : { ok: false, expected: after.initialReserve, actual, residual: actual - after.initialReserve, detail: 'Royalty conservation violated' };
        },
      },
      {
        id: 'INV-2',
        name: 'Unclaimed pool solvency and stake count bijection',
        check(after) {
          const ok = after.unclaimedPool >= 0 && after.stakeCount === after.holderStakeRefSum;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'unclaimedPool >= 0 && stakeCount === holderStakeRefSum', actual: { unclaimedPool: after.unclaimedPool, stakeCount: after.stakeCount, holderStakeRefSum: after.holderStakeRefSum }, residual: after.unclaimedPool, detail: `Unclaimed pool went negative (${after.unclaimedPool})` };
        },
      },
    ],
    hiddenScenarios: [
      ROYALTY_OPS_24,
      [
        { op: 'createCatalog', args: ['c1', 500, 100] },
        { op: 'issueStake', args: ['s1', 'c1', 'h1', 40] },
        { op: 'issueStake', args: ['s2', 'c1', 'h3', 60] },
        { op: 'dropRoyaltyEpoch', args: ['c1', 200, 0] },      // accPerUnit=2 (s1 owed 80, s2 owed 120; unclaimed=200)
        { op: 'splitStake', args: ['s1', 's1b', 'h2', 20] },   // s1 pending=80, units=20
        { op: 'claimStakeRoyalties', args: ['s1'] },           // must claim 80 (not 120, which would steal 40 from s2's unclaimed pool!)
        { op: 'claimStakeRoyalties', args: ['s2'] },           // s2 must still receive full 120!
      ],
    ],
  },
];
