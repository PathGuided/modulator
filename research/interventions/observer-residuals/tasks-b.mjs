// Tasks 5-8 for observer-residuals prospective study:
// 5. token-vesting     (createVestingPool)
// 6. circuit-credits   (createApiCreditGateway)
// 7. scheduler-quota   (createFairQueueCluster)
// 8. inventory-ledger  (createLotWarehouse)

const VESTING_ORACLE = `function createVestingPool(poolTotal) {
  let unallocatedPool = poolTotal;
  let totalClaimed = 0;
  let forfeitedTaxPool = 0;
  let clockSec = 0;
  const grants = new Map();

  function syncGrant(g) {
    if (clockSec < g.cliffSec) return;
    const accrued = Math.min(g.total, Math.floor((g.total * clockSec) / g.endSec));
    const newlyVested = Math.max(0, Math.min(g.unvested, accrued - (g.claimed + g.vestedLocked)));
    g.unvested -= newlyVested;
    g.vestedLocked += newlyVested;
  }

  return {
    createGrant(grantId, total, cliffSec, endSec) {
      if (grants.has(grantId) || total <= 0 || total > unallocatedPool) return false;
      if (cliffSec < 0 || endSec <= Math.max(cliffSec, clockSec)) return false;
      unallocatedPool -= total;
      const g = { total, claimed: 0, vestedLocked: 0, unvested: total, cliffSec, endSec };
      syncGrant(g);
      grants.set(grantId, g);
      return true;
    },
    advanceClock(nextSec) {
      if (nextSec < clockSec) return false;
      clockSec = nextSec;
      for (const g of grants.values()) syncGrant(g);
      return true;
    },
    accelerateGrant(grantId, bonusUnits) {
      const g = grants.get(grantId);
      if (!g || bonusUnits <= 0) return false;
      const shift = Math.min(g.unvested, bonusUnits);
      g.unvested -= shift;
      g.vestedLocked += shift;
      return true;
    },
    partialRevoke(grantId, revokeUnvested, slashLockedBps) {
      const g = grants.get(grantId);
      if (!g || revokeUnvested < 0 || slashLockedBps < 0 || slashLockedBps > 10000) return false;
      const revoked = Math.min(g.unvested, revokeUnvested);
      const slashed = Math.floor((g.vestedLocked * slashLockedBps) / 10000);
      g.unvested -= revoked;
      g.vestedLocked -= slashed;
      g.total -= (revoked + slashed);
      unallocatedPool += revoked;
      forfeitedTaxPool += slashed;
      return true;
    },
    claimVested(grantId, maxUnits) {
      const g = grants.get(grantId);
      if (!g || maxUnits <= 0 || g.vestedLocked === 0) return 0;
      const taken = Math.min(g.vestedLocked, maxUnits);
      g.vestedLocked -= taken;
      g.claimed += taken;
      totalClaimed += taken;
      return taken;
    },
    snapshot() {
      let lockedSum = 0, unvestedSum = 0, partitionMismatches = 0;
      for (const g of grants.values()) {
        lockedSum += g.vestedLocked;
        unvestedSum += g.unvested;
        if (g.claimed + g.vestedLocked + g.unvested !== g.total || g.unvested < 0 || g.vestedLocked < 0) {
          partitionMismatches += 1;
        }
      }
      return {
        poolTotal, unallocatedPool, totalClaimed, forfeitedTaxPool,
        clockSec, lockedSum, unvestedSum, partitionMismatches,
        grantCount: grants.size,
      };
    },
  };
}`;

const VESTING_BUGGY = VESTING_ORACLE.replace(
`    const newlyVested = Math.max(0, Math.min(g.unvested, accrued - (g.claimed + g.vestedLocked)));`,
`    const newlyVested = Math.max(0, accrued - (g.claimed + g.vestedLocked));`
).replace(
`      g.total -= (revoked + slashed);`,
`      g.total -= revoked;`
);

const CREDITS_ORACLE = `function createApiCreditGateway(mintedCredits) {
  let reservePool = mintedCredits;
  let settledRevenue = 0;
  let promoBurned = 0;
  const accounts = new Map();
  const streams = new Map();

  function getAcct(id) {
    if (!accounts.has(id)) accounts.set(id, { cash: 0, promo: 0, held: 0 });
    return accounts.get(id);
  }

  return {
    issueCredits(acctId, cashUnits, promoUnits = 0) {
      const sum = cashUnits + promoUnits;
      if (cashUnits < 0 || promoUnits < 0 || sum <= 0 || sum > reservePool) return false;
      const a = getAcct(acctId);
      reservePool -= sum;
      a.cash += cashUnits;
      a.promo += promoUnits;
      return true;
    },
    startStream(streamId, acctId, deposit) {
      if (streams.has(streamId) || deposit <= 0) return false;
      const a = getAcct(acctId);
      if (a.cash + a.promo < deposit) return false;
      const promoPart = Math.min(a.promo, deposit);
      const cashPart = deposit - promoPart;
      a.promo -= promoPart;
      a.cash -= cashPart;
      a.held += deposit;
      streams.set(streamId, { acctId, holdTotal: deposit, promoPart, meterUsed: 0 });
      return true;
    },
    meterUsage(streamId, units) {
      const s = streams.get(streamId);
      if (!s || units <= 0 || s.meterUsed + units > s.holdTotal) return false;
      s.meterUsed += units;
      return true;
    },
    topUpStream(streamId, extraDeposit) {
      const s = streams.get(streamId);
      if (!s || extraDeposit <= 0) return false;
      const a = getAcct(s.acctId);
      if (a.cash + a.promo < extraDeposit) return false;
      const addPromo = Math.min(a.promo, extraDeposit);
      const addCash = extraDeposit - addPromo;
      a.promo -= addPromo;
      a.cash -= addCash;
      a.held += extraDeposit;
      s.holdTotal += extraDeposit;
      s.promoPart += addPromo;
      return true;
    },
    closeStream(streamId) {
      const s = streams.get(streamId);
      if (!s) return false;
      const a = getAcct(s.acctId);
      const promoConsumed = Math.min(s.promoPart, s.meterUsed);
      const cashConsumed = s.meterUsed - promoConsumed;
      const cashPart = s.holdTotal - s.promoPart;
      a.held -= s.holdTotal;
      promoBurned += promoConsumed;
      settledRevenue += cashConsumed;
      a.promo += (s.promoPart - promoConsumed);
      a.cash += (cashPart - cashConsumed);
      streams.delete(streamId);
      return true;
    },
    expirePromo(acctId) {
      const a = getAcct(acctId);
      if (a.held !== 0) return 0;
      const expired = a.promo;
      a.promo = 0;
      reservePool += expired;
      return expired;
    },
    snapshot() {
      let acctCashSum = 0, acctPromoSum = 0, acctHeldSum = 0;
      for (const a of accounts.values()) {
        acctCashSum += a.cash;
        acctPromoSum += a.promo;
        acctHeldSum += a.held;
      }
      let streamHoldSum = 0;
      for (const s of streams.values()) streamHoldSum += s.holdTotal;
      return {
        mintedCredits, reservePool, settledRevenue, promoBurned,
        acctCashSum, acctPromoSum, acctHeldSum, streamHoldSum,
        openStreams: streams.size,
      };
    },
  };
}`;

const CREDITS_BUGGY = CREDITS_ORACLE.replace(
`      a.promo -= addPromo;
      a.cash -= addCash;
      a.held += extraDeposit;`,
`      a.promo -= addPromo;
      a.cash -= addCash;
      a.held += addCash;`
);

const SCHEDULER_ORACLE = `function createFairQueueCluster(clusterCpu) {
  let freeCpu = clusterCpu;
  let completedTasks = 0;
  const queues = new Map();
  const tasks = new Map();

  return {
    registerQueue(queueId, guaranteedCpu, maxBorrowCpu) {
      if (queues.has(queueId) || guaranteedCpu < 0 || guaranteedCpu > freeCpu || maxBorrowCpu < 0) return false;
      freeCpu -= guaranteedCpu;
      queues.set(queueId, {
        guaranteed: guaranteedCpu,
        idleGuaranteed: guaranteedCpu,
        maxBorrow: maxBorrowCpu,
        borrowed: 0,
        used: 0,
      });
      return true;
    },
    launchTask(taskId, queueId, cpu) {
      const q = queues.get(queueId);
      if (!q || tasks.has(taskId) || cpu <= 0) return false;
      const fromGuar = Math.min(q.idleGuaranteed, cpu);
      const fromBorrow = cpu - fromGuar;
      if (fromBorrow > freeCpu || q.borrowed + fromBorrow > q.maxBorrow) return false;
      q.idleGuaranteed -= fromGuar;
      freeCpu -= fromBorrow;
      q.borrowed += fromBorrow;
      q.used += cpu;
      tasks.set(taskId, { queueId, cpu, fromBorrow });
      return true;
    },
    migrateTask(taskId, dstQueueId) {
      const t = tasks.get(taskId);
      const dst = queues.get(dstQueueId);
      if (!t || !dst || t.queueId === dstQueueId) return false;
      const src = queues.get(t.queueId);
      const poolFreeAfterRelease = freeCpu + t.fromBorrow;
      const dstFromGuar = Math.min(dst.idleGuaranteed, t.cpu);
      const dstBorrow = t.cpu - dstFromGuar;
      if (dstBorrow > poolFreeAfterRelease || dst.borrowed + dstBorrow > dst.maxBorrow) return false;
      const srcGuar = t.cpu - t.fromBorrow;
      src.idleGuaranteed += srcGuar;
      src.borrowed -= t.fromBorrow;
      src.used -= t.cpu;
      freeCpu = poolFreeAfterRelease - dstBorrow;
      dst.idleGuaranteed -= dstFromGuar;
      dst.borrowed += dstBorrow;
      dst.used += t.cpu;
      t.queueId = dstQueueId;
      t.fromBorrow = dstBorrow;
      return true;
    },
    resizeTask(taskId, nextCpu) {
      const t = tasks.get(taskId);
      if (!t || nextCpu <= 0) return false;
      const q = queues.get(t.queueId);
      const curGuar = t.cpu - t.fromBorrow;
      const availGuar = q.idleGuaranteed + curGuar;
      const availPool = freeCpu + t.fromBorrow;
      const nextGuar = Math.min(availGuar, nextCpu);
      const nextBorrow = nextCpu - nextGuar;
      const otherBorrowed = q.borrowed - t.fromBorrow;
      if (nextBorrow > availPool || otherBorrowed + nextBorrow > q.maxBorrow) return false;
      q.idleGuaranteed = availGuar - nextGuar;
      freeCpu = availPool - nextBorrow;
      q.borrowed = otherBorrowed + nextBorrow;
      q.used = q.used - t.cpu + nextCpu;
      t.cpu = nextCpu;
      t.fromBorrow = nextBorrow;
      return true;
    },
    finishTask(taskId) {
      const t = tasks.get(taskId);
      if (!t) return false;
      const q = queues.get(t.queueId);
      q.idleGuaranteed += (t.cpu - t.fromBorrow);
      freeCpu += t.fromBorrow;
      q.borrowed -= t.fromBorrow;
      q.used -= t.cpu;
      completedTasks += 1;
      tasks.delete(taskId);
      return true;
    },
    snapshot() {
      let idleGuarSum = 0, queueUsedSum = 0, queueBorrowSum = 0;
      for (const q of queues.values()) {
        idleGuarSum += q.idleGuaranteed;
        queueUsedSum += q.used;
        queueBorrowSum += q.borrowed;
      }
      let taskCpuSum = 0, taskBorrowSum = 0;
      for (const t of tasks.values()) {
        taskCpuSum += t.cpu;
        taskBorrowSum += t.fromBorrow;
      }
      return {
        clusterCpu, freeCpu, idleGuarSum, queueUsedSum, queueBorrowSum,
        taskCpuSum, taskBorrowSum, runningTasks: tasks.size, completedTasks,
      };
    },
  };
}`;

const SCHEDULER_BUGGY = SCHEDULER_ORACLE.replace(
`      const poolFreeAfterRelease = freeCpu + t.fromBorrow;
      const dstFromGuar = Math.min(dst.idleGuaranteed, t.cpu);
      const dstBorrow = t.cpu - dstFromGuar;
      if (dstBorrow > poolFreeAfterRelease || dst.borrowed + dstBorrow > dst.maxBorrow) return false;
      const srcGuar = t.cpu - t.fromBorrow;
      src.idleGuaranteed += srcGuar;
      src.borrowed -= t.fromBorrow;
      src.used -= t.cpu;
      freeCpu = poolFreeAfterRelease - dstBorrow;`,
`      freeCpu += t.fromBorrow;
      const dstFromGuar = Math.min(dst.idleGuaranteed, t.cpu);
      const dstBorrow = t.cpu - dstFromGuar;
      if (dstBorrow > freeCpu || dst.borrowed + dstBorrow > dst.maxBorrow) return false;
      const srcGuar = t.cpu - t.fromBorrow;
      src.idleGuaranteed += srcGuar;
      src.borrowed -= t.fromBorrow;
      src.used -= t.cpu;
      freeCpu -= dstBorrow;`
);

const WAREHOUSE_ORACLE = `function createLotWarehouse(warehouseCapUnits) {
  let freeCapacity = warehouseCapUnits;
  let bondedStock = 0;
  let dutyPaidStock = 0;
  let shippedTotal = 0;
  let scrappedTotal = 0;
  const lots = new Map();

  return {
    receiveBondedLot(lotId, units) {
      if (lots.has(lotId) || units <= 0 || units > freeCapacity) return false;
      freeCapacity -= units;
      bondedStock += units;
      lots.set(lotId, { status: 'bonded', avail: units, held: 0 });
      return true;
    },
    placeHold(lotId, qty) {
      const lot = lots.get(lotId);
      if (!lot || qty <= 0 || lot.avail < qty) return false;
      lot.avail -= qty;
      lot.held += qty;
      return true;
    },
    releaseHold(lotId, qty) {
      const lot = lots.get(lotId);
      if (!lot || qty <= 0 || lot.held < qty) return false;
      lot.held -= qty;
      lot.avail += qty;
      return true;
    },
    clearCustoms(lotId) {
      const lot = lots.get(lotId);
      if (!lot || lot.status !== 'bonded') return false;
      const totalLotUnits = lot.avail + lot.held;
      bondedStock -= totalLotUnits;
      dutyPaidStock += totalLotUnits;
      lot.status = 'paid';
      return true;
    },
    shipFromHold(lotId, qty) {
      const lot = lots.get(lotId);
      if (!lot || lot.status !== 'paid' || qty <= 0 || lot.held < qty) return false;
      lot.held -= qty;
      dutyPaidStock -= qty;
      freeCapacity += qty;
      shippedTotal += qty;
      if (lot.avail === 0 && lot.held === 0) lots.delete(lotId);
      return true;
    },
    scrapDamaged(lotId, qty) {
      const lot = lots.get(lotId);
      if (!lot || qty <= 0 || lot.avail < qty) return false;
      lot.avail -= qty;
      if (lot.status === 'bonded') bondedStock -= qty;
      else dutyPaidStock -= qty;
      freeCapacity += qty;
      scrappedTotal += qty;
      if (lot.avail === 0 && lot.held === 0) lots.delete(lotId);
      return true;
    },
    snapshot() {
      let liveBondedSum = 0, livePaidSum = 0, totalHeld = 0;
      for (const l of lots.values()) {
        const units = l.avail + l.held;
        totalHeld += l.held;
        if (l.status === 'bonded') liveBondedSum += units;
        else livePaidSum += units;
      }
      return {
        warehouseCapUnits, freeCapacity, bondedStock, dutyPaidStock,
        liveBondedSum, livePaidSum, totalHeld, shippedTotal, scrappedTotal,
        activeLots: lots.size,
      };
    },
  };
}`;

const WAREHOUSE_BUGGY = WAREHOUSE_ORACLE.replace(
`      const totalLotUnits = lot.avail + lot.held;
      bondedStock -= totalLotUnits;
      dutyPaidStock += totalLotUnits;`,
`      bondedStock -= lot.avail;
      dutyPaidStock += lot.avail;`
);

export const TASKS_B = [
  {
    id: 'token-vesting',
    fnName: 'createVestingPool',
    initArgs: [1000],
    oracleCode: VESTING_ORACLE,
    buggyCode: VESTING_BUGGY,
    contract: [
      '`createVestingPool(poolTotal)` manages cliff/linear token vesting schedules, monotonic clock advancement, bonus vesting acceleration, partial unvested revocation with optional locked-vested slashing, and beneficiary claims.',
      'Public contract invariants:',
      '- `INV-1` (Pool token conservation): `unallocatedPool + totalClaimed + forfeitedTaxPool + lockedSum + unvestedSum === poolTotal`.',
      '- `INV-2` (Per-grant partition integrity): `partitionMismatches === 0` (every grant satisfies `claimed + vestedLocked + unvested === total` with non-negative buckets).',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Token pool conservation',
        check(after) {
          const sum = after.unallocatedPool + after.totalClaimed + after.forfeitedTaxPool + after.lockedSum + after.unvestedSum;
          return sum === after.poolTotal
            ? { ok: true }
            : { ok: false, expected: after.poolTotal, actual: sum, residual: sum - after.poolTotal, detail: 'sum of unallocated, claimed, forfeited, locked, and unvested must equal poolTotal' };
        },
      },
      {
        id: 'INV-2',
        name: 'Per-grant bucket partition integrity',
        check(after) {
          return after.partitionMismatches === 0
            ? { ok: true }
            : { ok: false, expected: 0, actual: after.partitionMismatches, residual: after.partitionMismatches, detail: 'claimed + vestedLocked + unvested must equal total for every grant' };
        },
      },
    ],
    unitTestInstances: ['p1', 'p2'],
    unitTestsCode: [
      'const p1 = createVestingPool(500); p1.createGrant("g1", 200, 10, 100); p1.advanceClock(50); p1.claimVested("g1", 60);',
      'const p2 = createVestingPool(500); p2.createGrant("g2", 200, 20, 100); p2.advanceClock(30); p2.partialRevoke("g2", 50, 0);',
    ].join('\n'),
    ops24: [
      { op: 'createGrant', args: ['G1', 300, 20, 100] },
      { op: 'createGrant', args: ['G2', 250, 10, 100] },
      { op: 'createGrant', args: ['G3', 200, 30, 120] },
      { op: 'advanceClock', args: [25] },               // G1 vested=75, G2 vested=62, G3=0
      { op: 'claimVested', args: ['G2', 40] },
      { op: 'accelerateGrant', args: ['G1', 25] },      // G1 locked=100, unvested=200
      { op: 'partialRevoke', args: ['G2', 30, 0] },     // slashLockedBps=0 -> works!
      { op: 'partialRevoke', args: ['G1', 50, 2000] },  // Step 8: t*=8! slashes 20% of 100=20 into forfeitedTaxPool, forgets g.total -= 20! INV-2 fires!
      { op: 'advanceClock', args: [50] },               // G1 re-vests from inflated g.total!
      { op: 'claimVested', args: ['G1', 90] },
      { op: 'advanceClock', args: [80] },
      { op: 'accelerateGrant', args: ['G3', 40] },
      { op: 'partialRevoke', args: ['G3', 20, 2500] },
      { op: 'advanceClock', args: [100] },              // G1 unvested driven negative!
      { op: 'claimVested', args: ['G1', 200] },
      { op: 'claimVested', args: ['G2', 200] },
      { op: 'createGrant', args: ['G4', 180, 110, 200] },
      { op: 'advanceClock', args: [120] },
      { op: 'claimVested', args: ['G3', 150] },
      { op: 'partialRevoke', args: ['G4', 40, 1000] },
      { op: 'advanceClock', args: [160] },
      { op: 'claimVested', args: ['G4', 80] },
      { op: 'advanceClock', args: [200] },
      { op: 'claimVested', args: ['G4', 100] },
    ],
    hiddenSequences: [
      [
        { op: 'createGrant', args: ['x', 400, 10, 100] },
        { op: 'advanceClock', args: [50] },
        { op: 'partialRevoke', args: ['x', 100, 5000] },
        { op: 'advanceClock', args: [100] },
        { op: 'claimVested', args: ['x', 500] },
      ],
      [
        { op: 'createGrant', args: ['y', 300, 0, 60] },
        { op: 'accelerateGrant', args: ['y', 120] },
        { op: 'partialRevoke', args: ['y', 60, 2500] },
        { op: 'advanceClock', args: [60] },
      ],
    ],
  },
  {
    id: 'circuit-credits',
    fnName: 'createApiCreditGateway',
    initArgs: [1000],
    oracleCode: CREDITS_ORACLE,
    buggyCode: CREDITS_BUGGY,
    contract: [
      '`createApiCreditGateway(mintedCredits)` issues cash and promotional credits (promo spent first on deposits), opens metered streaming holds, tops up active streams, settles closed streams, and expires unused promo balances.',
      'Public contract invariants:',
      '- `INV-1` (Credit supply conservation): `reservePool + settledRevenue + promoBurned + acctCashSum + acctPromoSum + acctHeldSum === mintedCredits`.',
      '- `INV-2` (Stream hold bijection): `acctHeldSum === streamHoldSum` after every transition.',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Total credit conservation',
        check(after) {
          const sum = after.reservePool + after.settledRevenue + after.promoBurned + after.acctCashSum + after.acctPromoSum + after.acctHeldSum;
          return sum === after.mintedCredits
            ? { ok: true }
            : { ok: false, expected: after.mintedCredits, actual: sum, residual: sum - after.mintedCredits, detail: 'reservePool + settledRevenue + promoBurned + acctCashSum + acctPromoSum + acctHeldSum must equal mintedCredits' };
        },
      },
      {
        id: 'INV-2',
        name: 'Account held credits match active stream holds',
        check(after) {
          return after.acctHeldSum === after.streamHoldSum
            ? { ok: true }
            : { ok: false, expected: after.streamHoldSum, actual: after.acctHeldSum, residual: after.acctHeldSum - after.streamHoldSum, detail: 'acctHeldSum must equal streamHoldSum' };
        },
      },
    ],
    unitTestInstances: ['g1', 'g2'],
    unitTestsCode: [
      'const g1 = createApiCreditGateway(500); g1.issueCredits("a1", 100, 20); g1.startStream("s1", "a1", 50); g1.topUpStream("s1", 30); g1.meterUsage("s1", 60); g1.closeStream("s1");',
      'const g2 = createApiCreditGateway(500); g2.issueCredits("a2", 80, 30); g2.expirePromo("a2");',
    ].join('\n'),
    ops24: [
      { op: 'issueCredits', args: ['t1', 200, 30] },
      { op: 'issueCredits', args: ['t2', 250, 80] },
      { op: 'issueCredits', args: ['t3', 150, 40] },
      { op: 'startStream', args: ['S1', 't1', 60] },  // consumes all 30 promo + 30 cash -> t1.promo=0!
      { op: 'topUpStream', args: ['S1', 40] },        // t1.promo=0 -> addPromo=0 -> works cleanly!
      { op: 'meterUsage', args: ['S1', 75] },
      { op: 'closeStream', args: ['S1'] },
      { op: 'startStream', args: ['S2', 't2', 50] },  // consumes 50 promo -> t2 still has 30 promo left!
      { op: 'topUpStream', args: ['S2', 45] },        // Step 9: t*=9! addPromo=30, addCash=15 -> a.held += 15 instead of 45!
      { op: 'meterUsage', args: ['S2', 80] },
      { op: 'startStream', args: ['S3', 't3', 25] },  // t3 still has 15 promo left
      { op: 'topUpStream', args: ['S3', 30] },
      { op: 'meterUsage', args: ['S3', 40] },
      { op: 'closeStream', args: ['S2'] },            // t2.held goes negative!
      { op: 'closeStream', args: ['S3'] },
      { op: 'issueCredits', args: ['t1', 50, 25] },
      { op: 'startStream', args: ['S4', 't1', 40] },
      { op: 'meterUsage', args: ['S4', 25] },
      { op: 'closeStream', args: ['S4'] },
      { op: 'issueCredits', args: ['t2', 40, 25] },
      { op: 'expirePromo', args: ['t2'] },            // oracle: t2.held===0 -> expires 25 promo to reservePool! bug: t2.held===-30 !== 0 -> expires 0!
      { op: 'startStream', args: ['S5', 't2', 60] },
      { op: 'meterUsage', args: ['S5', 50] },
      { op: 'closeStream', args: ['S5'] },
    ],
    hiddenSequences: [
      [
        { op: 'issueCredits', args: ['u', 100, 100] },
        { op: 'startStream', args: ['st', 'u', 40] },
        { op: 'topUpStream', args: ['st', 40] },
        { op: 'meterUsage', args: ['st', 50] },
        { op: 'closeStream', args: ['st'] },
      ],
      [
        { op: 'issueCredits', args: ['v', 50, 60] },
        { op: 'startStream', args: ['s1', 'v', 20] },
        { op: 'topUpStream', args: ['s1', 35] },
        { op: 'closeStream', args: ['s1'] },
      ],
    ],
  },
  {
    id: 'scheduler-quota',
    fnName: 'createFairQueueCluster',
    initArgs: [300],
    oracleCode: SCHEDULER_ORACLE,
    buggyCode: SCHEDULER_BUGGY,
    contract: [
      '`createFairQueueCluster(clusterCpu)` allocates guaranteed and borrow-capped fair-share CPU queues, launches tasks (consuming idle guaranteed CPU first, then borrowing from `freeCpu` up to `maxBorrow`), migrates tasks across queues atomically, resizes tasks, and finishes tasks.',
      'Public contract invariants:',
      '- `INV-1` (Cluster CPU conservation): `freeCpu + idleGuarSum + taskCpuSum === clusterCpu`.',
      '- `INV-2` (Queue usage & borrow bijection): `queueUsedSum === taskCpuSum` and `queueBorrowSum === taskBorrowSum`.',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Cluster CPU conservation',
        check(after) {
          const sum = after.freeCpu + after.idleGuarSum + after.taskCpuSum;
          return sum === after.clusterCpu
            ? { ok: true }
            : { ok: false, expected: after.clusterCpu, actual: sum, residual: sum - after.clusterCpu, detail: 'freeCpu + idleGuarSum + taskCpuSum must equal clusterCpu' };
        },
      },
      {
        id: 'INV-2',
        name: 'Queue used and borrowed totals match running tasks',
        check(after) {
          if (after.queueUsedSum !== after.taskCpuSum || after.queueBorrowSum !== after.taskBorrowSum) {
            return {
              ok: false,
              expected: { used: after.taskCpuSum, borrow: after.taskBorrowSum },
              actual: { used: after.queueUsedSum, borrow: after.queueBorrowSum },
              residual: after.queueBorrowSum - after.taskBorrowSum,
              detail: 'queueUsedSum===taskCpuSum && queueBorrowSum===taskBorrowSum',
            };
          }
          return { ok: true };
        },
      },
    ],
    unitTestInstances: ['c1', 'c2'],
    unitTestsCode: [
      'const c1 = createFairQueueCluster(200); c1.registerQueue("q1", 60, 50); c1.launchTask("t1", "q1", 80); c1.resizeTask("t1", 50); c1.finishTask("t1");',
      'const c2 = createFairQueueCluster(200); c2.registerQueue("a", 50, 50); c2.registerQueue("b", 50, 50); c2.launchTask("t1", "a", 70); c2.migrateTask("t1", "b");',
    ].join('\n'),
    ops24: [
      { op: 'registerQueue', args: ['batch', 80, 60] },
      { op: 'registerQueue', args: ['interactive', 70, 30] },
      { op: 'registerQueue', args: ['ml', 50, 80] },        // freeCpu = 300 - 200 = 100
      { op: 'launchTask', args: ['T1', 'batch', 110] },     // guar=80, borrow=30 -> freeCpu=70
      { op: 'launchTask', args: ['T2', 'interactive', 60] },// guar=60 (idle=10), borrow=0
      { op: 'migrateTask', args: ['T2', 'ml'] },            // succeeds! ml guar=50, borrow=10 -> freeCpu=60
      { op: 'launchTask', args: ['T3', 'interactive', 50] },// guar=50 (idle=20), borrow=0
      { op: 'migrateTask', args: ['T1', 'interactive'] },   // Step 8: t*=8! T1 needs 110; interactive has idleGuar=20 -> dstBorrow=90 > maxBorrow(30) -> returns false AFTER mutating freeCpu += 30!
      { op: 'launchTask', args: ['T4', 'ml', 75] },         // ml idle=0, borrow=10+75=85 > 80 -> fails; wait: try 65!
      { op: 'launchTask', args: ['T5', 'ml', 65] },         // under bug: freeCpu=90 >= 65 (succeeds!); under oracle: freeCpu=60 < 65 (FAILS!)!
      { op: 'resizeTask', args: ['T1', 95] },
      { op: 'finishTask', args: ['T2'] },
      { op: 'migrateTask', args: ['T3', 'batch'] },
      { op: 'launchTask', args: ['T6', 'interactive', 85] },
      { op: 'resizeTask', args: ['T6', 95] },
      { op: 'migrateTask', args: ['T6', 'ml'] },
      { op: 'finishTask', args: ['T1'] },
      { op: 'launchTask', args: ['T7', 'batch', 120] },
      { op: 'finishTask', args: ['T3'] },
      { op: 'resizeTask', args: ['T7', 100] },
      { op: 'migrateTask', args: ['T7', 'ml'] },
      { op: 'finishTask', args: ['T6'] },
      { op: 'finishTask', args: ['T7'] },
      { op: 'finishTask', args: ['T5'] },
    ],
    hiddenSequences: [
      [
        { op: 'registerQueue', args: ['q1', 40, 60] },
        { op: 'registerQueue', args: ['q2', 40, 10] },
        { op: 'launchTask', args: ['j', 'q1', 90] }, // borrow=50
        { op: 'migrateTask', args: ['j', 'q2'] },   // must fail cleanly without leaking 50 into freeCpu!
        { op: 'finishTask', args: ['j'] },
      ],
      [
        { op: 'registerQueue', args: ['q1', 50, 80] },
        { op: 'registerQueue', args: ['q2', 20, 80] },
        { op: 'launchTask', args: ['j1', 'q1', 110] }, // borrow=60, freeCpu=170
        { op: 'migrateTask', args: ['j1', 'q2'] },     // dstBorrow=90 > maxBorrow(80) -> fail cleanly!
      ],
    ],
  },
  {
    id: 'inventory-ledger',
    fnName: 'createLotWarehouse',
    initArgs: [400],
    oracleCode: WAREHOUSE_ORACLE,
    buggyCode: WAREHOUSE_BUGGY,
    contract: [
      '`createLotWarehouse(warehouseCapUnits)` tracks bonded (duty-suspended) and duty-paid warehouse lots across receipts, export/order holds, hold releases, customs clearance of bonded lots, shipments from paid holds, and damaged scrap.',
      'Public contract invariants:',
      '- `INV-1` (Warehouse capacity conservation): `freeCapacity + bondedStock + dutyPaidStock === warehouseCapUnits`.',
      '- `INV-2` (Customs tier bijection): `bondedStock === liveBondedSum` and `dutyPaidStock === livePaidSum`.',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Warehouse physical capacity conservation',
        check(after) {
          const sum = after.freeCapacity + after.bondedStock + after.dutyPaidStock;
          return sum === after.warehouseCapUnits
            ? { ok: true }
            : { ok: false, expected: after.warehouseCapUnits, actual: sum, residual: sum - after.warehouseCapUnits, detail: 'freeCapacity + bondedStock + dutyPaidStock must equal warehouseCapUnits' };
        },
      },
      {
        id: 'INV-2',
        name: 'Bonded and duty-paid counters match live lots',
        check(after) {
          if (after.bondedStock !== after.liveBondedSum || after.dutyPaidStock !== after.livePaidSum) {
            return {
              ok: false,
              expected: { bonded: after.liveBondedSum, paid: after.livePaidSum },
              actual: { bonded: after.bondedStock, paid: after.dutyPaidStock },
              residual: { bondedDelta: after.bondedStock - after.liveBondedSum, paidDelta: after.dutyPaidStock - after.livePaidSum },
              detail: 'bondedStock===liveBondedSum && dutyPaidStock===livePaidSum',
            };
          }
          return { ok: true };
        },
      },
    ],
    unitTestInstances: ['w1', 'w2'],
    unitTestsCode: [
      'const w1 = createLotWarehouse(200); w1.receiveBondedLot("L1", 80); w1.clearCustoms("L1"); w1.placeHold("L1", 50); w1.shipFromHold("L1", 50);',
      'const w2 = createLotWarehouse(200); w2.receiveBondedLot("L2", 60); w2.placeHold("L2", 20); w2.releaseHold("L2", 20); w2.scrapDamaged("L2", 10);',
    ].join('\n'),
    ops24: [
      { op: 'receiveBondedLot', args: ['L1', 100] },
      { op: 'receiveBondedLot', args: ['L2', 120] },
      { op: 'receiveBondedLot', args: ['L3', 90] },
      { op: 'clearCustoms', args: ['L1'] },          // held===0 -> works cleanly!
      { op: 'placeHold', args: ['L1', 60] },
      { op: 'shipFromHold', args: ['L1', 40] },
      { op: 'placeHold', args: ['L2', 50] },         // L2 is bonded with avail=70, held=50!
      { op: 'scrapDamaged', args: ['L3', 20] },
      { op: 'placeHold', args: ['L3', 30] },
      { op: 'clearCustoms', args: ['L2'] },          // Step 10: t*=10! L2 has held=50 -> shifts only 70 instead of 120 from bondedStock to dutyPaidStock!
      { op: 'shipFromHold', args: ['L2', 50] },      // subtracts 50 from dutyPaidStock (70->20 while L2 still has 70 avail in paid)!
      { op: 'placeHold', args: ['L2', 70] },
      { op: 'shipFromHold', args: ['L2', 70] },      // dutyPaidStock becomes -30!
      { op: 'receiveBondedLot', args: ['L4', 80] },
      { op: 'clearCustoms', args: ['L3'] },
      { op: 'shipFromHold', args: ['L3', 30] },
      { op: 'placeHold', args: ['L4', 25] },
      { op: 'releaseHold', args: ['L4', 10] },
      { op: 'clearCustoms', args: ['L4'] },
      { op: 'shipFromHold', args: ['L4', 15] },
      { op: 'scrapDamaged', args: ['L1', 20] },
      { op: 'shipFromHold', args: ['L1', 20] },
      { op: 'scrapDamaged', args: ['L3', 40] },
      { op: 'scrapDamaged', args: ['L4', 65] },
    ],
    hiddenSequences: [
      [
        { op: 'receiveBondedLot', args: ['A', 100] },
        { op: 'placeHold', args: ['A', 100] },
        { op: 'clearCustoms', args: ['A'] },
        { op: 'shipFromHold', args: ['A', 100] },
      ],
      [
        { op: 'receiveBondedLot', args: ['B', 75] },
        { op: 'placeHold', args: ['B', 30] },
        { op: 'clearCustoms', args: ['B'] },
        { op: 'releaseHold', args: ['B', 15] },
        { op: 'scrapDamaged', args: ['B', 60] },
      ],
    ],
  },
];
