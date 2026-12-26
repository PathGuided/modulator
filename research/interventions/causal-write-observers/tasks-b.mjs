// Tasks 6-10 for causal-write-observers (delayed observability nu >= 8).
// Strictly disjoint from calibration domains (loyalty vouchers and container yard).

const WAL_ORACLE = `function createCompactionWalEngine(maxDiskMB) {
  let freeDiskMB = maxDiskMB;
  let liveWalMB = 0;
  let sstableLiveMB = 0;
  let tombstonePendingMB = 0;
  const tables = new Map();
  const segments = new Map();
  const sstables = new Map();

  function getTable(id) {
    if (!tables.has(id)) tables.set(id, { walCount: 0, sstCount: 0 });
    return tables.get(id);
  }

  return {
    appendWalSegment(segId, tableId, dataMB, indexMB) {
      const totalMB = dataMB + indexMB;
      if (segments.has(segId) || dataMB <= 0 || indexMB <= 0 || totalMB > freeDiskMB) return false;
      const tbl = getTable(tableId);
      freeDiskMB -= totalMB;
      liveWalMB += totalMB;
      tbl.walCount += 1;
      segments.set(segId, {
        tableId,
        dataMB,
        indexMB,
        totalMB,
        shadowedMB: 0,
      });
      return true;
    },
    markTombstones(segId, deadMB) {
      const s = segments.get(segId);
      if (!s || deadMB <= 0 || s.shadowedMB + deadMB >= s.dataMB) return false;
      liveWalMB -= deadMB;
      tombstonePendingMB += deadMB;
      s.shadowedMB += deadMB;
      return true;
    },
    coalesceWalSegments(dstSegId, srcSegId) {
      if (dstSegId === srcSegId) return false;
      const dst = segments.get(dstSegId);
      const src = segments.get(srcSegId);
      if (!dst || !src || dst.tableId !== src.tableId) return false;
      const tbl = getTable(dst.tableId);
      freeDiskMB += src.indexMB;
      liveWalMB -= src.indexMB;
      dst.dataMB += src.dataMB;
      dst.totalMB += src.dataMB;
      dst.shadowedMB += src.shadowedMB;
      tbl.walCount -= 1;
      segments.delete(srcSegId);
      return true;
    },
    flushWalToSstable(segId, sstId) {
      const s = segments.get(segId);
      if (!s || sstables.has(sstId)) return false;
      const tbl = getTable(s.tableId);
      const livePayload = s.totalMB - s.shadowedMB;
      tombstonePendingMB -= s.shadowedMB;
      freeDiskMB += s.shadowedMB;
      liveWalMB -= livePayload;
      sstableLiveMB += livePayload;
      tbl.walCount -= 1;
      tbl.sstCount += 1;
      sstables.set(sstId, { tableId: s.tableId, sizeMB: livePayload });
      segments.delete(segId);
      return true;
    },
    compactSstablePair(dstSstId, srcSstId, reclaimedMB = 0) {
      if (dstSstId === srcSstId) return false;
      const dst = sstables.get(dstSstId);
      const src = sstables.get(srcSstId);
      if (!dst || !src || dst.tableId !== src.tableId) return false;
      if (reclaimedMB < 0 || reclaimedMB >= dst.sizeMB + src.sizeMB) return false;
      const tbl = getTable(dst.tableId);
      dst.sizeMB = dst.sizeMB + src.sizeMB - reclaimedMB;
      sstableLiveMB -= reclaimedMB;
      freeDiskMB += reclaimedMB;
      tbl.sstCount -= 1;
      sstables.delete(srcSstId);
      return true;
    },
    dropSstable(sstId) {
      const sst = sstables.get(sstId);
      if (!sst) return false;
      const tbl = getTable(sst.tableId);
      sstableLiveMB -= sst.sizeMB;
      freeDiskMB += sst.sizeMB;
      tbl.sstCount -= 1;
      sstables.delete(sstId);
      return true;
    },
    snapshot() {
      let walRefSum = 0, sstRefSum = 0;
      for (const t of tables.values()) {
        walRefSum += t.walCount;
        sstRefSum += t.sstCount;
      }
      return {
        maxDiskMB,
        freeDiskMB,
        liveWalMB,
        sstableLiveMB,
        tombstonePendingMB,
        walSegCount: segments.size,
        walRefSum,
        sstCount: sstables.size,
        sstRefSum,
      };
    },
  };
}`;

const WAL_BUGGY = WAL_ORACLE.replace(
`      dst.dataMB += src.dataMB;
      dst.totalMB += src.dataMB;
      dst.shadowedMB += src.shadowedMB;`,
`      dst.dataMB += src.dataMB;
      dst.totalMB += src.dataMB;`
);

const WAL_SYMPTOMATIC = WAL_BUGGY.replace(
`      const livePayload = s.totalMB - s.shadowedMB;
      tombstonePendingMB -= s.shadowedMB;
      freeDiskMB += s.shadowedMB;
      liveWalMB -= livePayload;`,
`      const livePayload = Math.min(liveWalMB, s.totalMB - s.shadowedMB);
      const actualTombstone = s.totalMB - livePayload;
      tombstonePendingMB -= actualTombstone;
      freeDiskMB += actualTombstone;
      liveWalMB -= livePayload;`
);

const WAL_OPS_24 = [
  { op: 'appendWalSegment', args: ['W1', 'T1', 50, 6] },       // liveWal=56
  { op: 'appendWalSegment', args: ['W2', 'T1', 40, 5] },       // liveWal=101
  { op: 'markTombstones', args: ['W1', 10] },                  // liveWal=91, tomb=10
  { op: 'markTombstones', args: ['W2', 20] },                  // liveWal=71, tomb=30
  { op: 'coalesceWalSegments', args: ['W1', 'W2'] },           // Step 5: t_fault=5! drops W2.index=5 -> liveWal=66, W1.total=96, W1.shadowed=10 (lost 20!)
  { op: 'appendWalSegment', args: ['W3', 'T2', 30, 4] },       // liveWal=100
  { op: 'markTombstones', args: ['W3', 8] },                   // liveWal=92, tomb=38
  { op: 'flushWalToSstable', args: ['W3', 'S3'] },             // W3 livePayload=26 -> liveWal=66, tomb=30
  { op: 'appendWalSegment', args: ['W4', 'T2', 25, 5] },       // liveWal=96
  { op: 'flushWalToSstable', args: ['W4', 'S4'] },             // W4 livePayload=30 -> liveWal=66
  { op: 'compactSstablePair', args: ['S3', 'S4', 6] },
  { op: 'appendWalSegment', args: ['W5', 'T1', 10, 2] },       // liveWal=78 (W1 true live=66 + W5 live=12 = 78; buggy W1 claims 86!)
  { op: 'flushWalToSstable', args: ['W1', 'S1'] },             // Step 13: t*=13! buggy W1 subtracts 86 from liveWal=78 -> liveWal=-8!
  { op: 'flushWalToSstable', args: ['W5', 'S5'] },
  { op: 'compactSstablePair', args: ['S1', 'S5', 4] },
  { op: 'dropSstable', args: ['S3'] },
  { op: 'appendWalSegment', args: ['W6', 'T1', 35, 5] },
  { op: 'appendWalSegment', args: ['W7', 'T1', 25, 4] },
  { op: 'markTombstones', args: ['W7', 10] },
  { op: 'coalesceWalSegments', args: ['W6', 'W7'] },
  { op: 'flushWalToSstable', args: ['W6', 'S6'] },
  { op: 'compactSstablePair', args: ['S1', 'S6', 10] },
  { op: 'dropSstable', args: ['S1'] },
  { op: 'appendWalSegment', args: ['W8', 'T2', 20, 4] },
];

const RETAINER_ORACLE = `function createMilestoneRetainerEscrow(initialBank) {
  let bankPool = initialBank;
  let contractorPaid = 0;
  let arbFees = 0;
  const clients = new Map();
  const contracts = new Map();

  function getClient(id) {
    if (!clients.has(id)) clients.set(id, { cash: 0, suretyCredit: 0, activeContracts: 0 });
    return clients.get(id);
  }

  return {
    fundClient(clientId, cash, suretyCredit = 0) {
      const sum = cash + suretyCredit;
      if (cash < 0 || suretyCredit < 0 || sum <= 0 || sum > bankPool) return false;
      const cl = getClient(clientId);
      bankPool -= sum;
      cl.cash += cash;
      cl.suretyCredit += suretyCredit;
      return true;
    },
    openContract(cid, clientId, budget, retainerBps = 1000) {
      if (contracts.has(cid) || budget <= 0 || retainerBps < 0 || retainerBps >= 5000) return false;
      const cl = getClient(clientId);
      const suretyBacked = Math.min(cl.suretyCredit, budget);
      const cashBacked = budget - suretyBacked;
      if (cl.cash < cashBacked) return false;
      cl.suretyCredit -= suretyBacked;
      cl.cash -= cashBacked;
      cl.activeContracts += 1;
      contracts.set(cid, {
        clientId,
        remainingWork: budget,
        retainerHeld: 0,
        retainerBps,
        cashBacked,
        suretyBacked,
      });
      return true;
    },
    approveMilestone(cid, workAmount) {
      const c = contracts.get(cid);
      if (!c || workAmount <= 0 || workAmount > c.remainingWork) return false;
      const holdback = Math.floor((workAmount * c.retainerBps) / 10000);
      const payout = workAmount - holdback;
      const cashBurn = Math.min(c.cashBacked, payout);
      const suretyBurn = payout - cashBurn;
      c.remainingWork -= workAmount;
      c.retainerHeld += holdback;
      c.cashBacked -= cashBurn;
      c.suretyBacked -= suretyBurn;
      contractorPaid += payout;
      return true;
    },
    amendContractScope(cid, extraBudget) {
      const c = contracts.get(cid);
      if (!c || extraBudget <= 0) return false;
      const cl = getClient(c.clientId);
      const suretyAdd = Math.min(cl.suretyCredit, extraBudget);
      const cashAdd = extraBudget - suretyAdd;
      if (cl.cash < cashAdd) return false;
      cl.suretyCredit -= suretyAdd;
      cl.cash -= cashAdd;
      c.remainingWork += extraBudget;
      c.suretyBacked += suretyAdd;
      c.cashBacked += cashAdd;
      return true;
    },
    completeAndReleaseRetainer(cid) {
      const c = contracts.get(cid);
      if (!c || c.remainingWork !== 0) return false;
      contractorPaid += c.retainerHeld;
      getClient(c.clientId).activeContracts -= 1;
      contracts.delete(cid);
      return true;
    },
    terminateContract(cid, arbFee = 5) {
      const c = contracts.get(cid);
      if (!c || arbFee < 0 || c.remainingWork + c.retainerHeld < arbFee) return false;
      const cl = getClient(c.clientId);
      const feeCash = Math.min(c.cashBacked, arbFee);
      const feeSurety = arbFee - feeCash;
      arbFees += arbFee;
      cl.cash += (c.cashBacked - feeCash);
      cl.suretyCredit += (c.suretyBacked - feeSurety);
      cl.activeContracts -= 1;
      contracts.delete(cid);
      return true;
    },
    expireIdleSurety(clientId) {
      const cl = getClient(clientId);
      if (cl.activeContracts > 0) return 0;
      const swept = cl.suretyCredit;
      bankPool += swept;
      cl.suretyCredit = 0;
      return swept;
    },
    snapshot() {
      let clientCashSum = 0, clientSuretySum = 0, activeContractRefSum = 0;
      for (const cl of clients.values()) {
        clientCashSum += cl.cash;
        clientSuretySum += cl.suretyCredit;
        activeContractRefSum += cl.activeContracts;
      }
      let lockedContractSum = 0;
      for (const c of contracts.values()) {
        lockedContractSum += (c.remainingWork + c.retainerHeld);
      }
      return {
        initialBank,
        bankPool,
        contractorPaid,
        arbFees,
        clientCashSum,
        clientSuretySum,
        lockedContractSum,
        contractCount: contracts.size,
        activeContractRefSum,
      };
    },
  };
}`;

const RETAINER_BUGGY = RETAINER_ORACLE.replace(
`      const cashBurn = Math.min(c.cashBacked, payout);
      const suretyBurn = payout - cashBurn;`,
`      const cashBurn = Math.min(c.cashBacked, workAmount);
      const suretyBurn = workAmount - cashBurn;`
);

const RETAINER_SYMPTOMATIC = RETAINER_BUGGY.replace(
`      const feeCash = Math.min(c.cashBacked, arbFee);
      const feeSurety = arbFee - feeCash;
      arbFees += arbFee;
      cl.cash += (c.cashBacked - feeCash);
      cl.suretyCredit += (c.suretyBacked - feeSurety);`,
`      const refund = (c.remainingWork + c.retainerHeld) - arbFee;
      arbFees += arbFee;
      cl.cash += refund;`
);

const RETAINER_OPS_24 = [
  { op: 'fundClient', args: ['CL1', 250, 60] },
  { op: 'fundClient', args: ['CL2', 200, 40] },
  { op: 'openContract', args: ['K1', 'CL1', 200, 1000] },      // surety=60, cash=140
  { op: 'openContract', args: ['K2', 'CL2', 120, 1000] },
  { op: 'approveMilestone', args: ['K1', 100] },               // Step 5: t_fault=5! holdback=10, payout=90, burns 100 backing instead of 90!
  { op: 'approveMilestone', args: ['K2', 60] },
  { op: 'approveMilestone', args: ['K2', 60] },
  { op: 'completeAndReleaseRetainer', args: ['K2'] },          // happy-path complete ignores backing -> still 0 residual!
  { op: 'expireIdleSurety', args: ['CL2'] },
  { op: 'amendContractScope', args: ['K1', 50] },
  { op: 'approveMilestone', args: ['K1', 80] },                // second milestone: holdback=8, loses another 8 backing (-18 total)
  { op: 'fundClient', args: ['CL3', 180, 30] },
  { op: 'openContract', args: ['K3', 'CL3', 150, 1000] },
  { op: 'approveMilestone', args: ['K3', 50] },
  { op: 'terminateContract', args: ['K1', 5] },                // Step 15: t*=15! under-refunds by -18!
  { op: 'expireIdleSurety', args: ['CL1'] },
  { op: 'terminateContract', args: ['K3', 5] },
  { op: 'expireIdleSurety', args: ['CL3'] },
  { op: 'openContract', args: ['K4', 'CL2', 90, 1000] },
  { op: 'approveMilestone', args: ['K4', 40] },
  { op: 'terminateContract', args: ['K4', 4] },
  { op: 'expireIdleSurety', args: ['CL2'] },
  { op: 'fundClient', args: ['CL1', 40, 10] },
  { op: 'expireIdleSurety', args: ['CL1'] },
];

const VESTING_ORACLE = `function createEquityVestingVault(totalSharePool) {
  let treasuryShares = totalSharePool;
  let employeeIssued = 0;
  let taxRemitted = 0;
  let forfeitedShares = 0;
  const employees = new Map();
  const grants = new Map();

  function getEmployee(id) {
    if (!employees.has(id)) employees.set(id, { ownedShares: 0, activeGrants: 0 });
    return employees.get(id);
  }

  return {
    issueGrant(grantId, empId, shares, taxBps = 2500) {
      if (grants.has(grantId) || shares <= 0 || shares > treasuryShares || taxBps < 0 || taxBps >= 8000) return false;
      const e = getEmployee(empId);
      treasuryShares -= shares;
      e.activeGrants += 1;
      grants.set(grantId, {
        empId,
        grossLocked: shares,
        unvested: shares,
        vestedNet: 0,
        taxEscrow: 0,
        taxBps,
      });
      return true;
    },
    vestScheduleSlice(grantId, sliceShares) {
      const g = grants.get(grantId);
      if (!g || sliceShares <= 0 || sliceShares > g.unvested) return false;
      const tax = Math.floor((sliceShares * g.taxBps) / 10000);
      const net = sliceShares - tax;
      g.unvested -= sliceShares;
      g.vestedNet += net;
      g.taxEscrow += tax;
      return true;
    },
    accelerateWithBonus(grantId, accelFromUnvested, bonusFromTreasury) {
      const g = grants.get(grantId);
      const totalAccel = accelFromUnvested + bonusFromTreasury;
      if (!g || accelFromUnvested < 0 || accelFromUnvested > g.unvested) return false;
      if (bonusFromTreasury < 0 || bonusFromTreasury > treasuryShares || totalAccel <= 0) return false;
      const tax = Math.floor((totalAccel * g.taxBps) / 10000);
      const net = totalAccel - tax;
      treasuryShares -= bonusFromTreasury;
      g.grossLocked += bonusFromTreasury;
      g.unvested -= accelFromUnvested;
      g.vestedNet += net;
      g.taxEscrow += tax;
      return true;
    },
    claimVestedShares(grantId, claimNet) {
      const g = grants.get(grantId);
      if (!g || claimNet <= 0 || claimNet > g.vestedNet) return false;
      const e = getEmployee(g.empId);
      const remitTax = claimNet === g.vestedNet
        ? g.taxEscrow
        : Math.floor((g.taxEscrow * claimNet) / g.vestedNet);
      g.vestedNet -= claimNet;
      g.taxEscrow -= remitTax;
      g.grossLocked -= (claimNet + remitTax);
      employeeIssued += claimNet;
      e.ownedShares += claimNet;
      taxRemitted += remitTax;
      return true;
    },
    forfeitUnvestedSlice(grantId, slashShares) {
      const g = grants.get(grantId);
      if (!g || slashShares <= 0 || slashShares > g.unvested) return false;
      g.unvested -= slashShares;
      g.grossLocked -= slashShares;
      forfeitedShares += slashShares;
      return true;
    },
    terminateGrantDeparture(grantId) {
      const g = grants.get(grantId);
      if (!g) return false;
      const e = getEmployee(g.empId);
      forfeitedShares += g.unvested;
      employeeIssued += g.vestedNet;
      e.ownedShares += g.vestedNet;
      taxRemitted += g.taxEscrow;
      e.activeGrants -= 1;
      grants.delete(grantId);
      return true;
    },
    snapshot() {
      let empOwnedSum = 0, activeGrantRefSum = 0;
      for (const e of employees.values()) {
        empOwnedSum += e.ownedShares;
        activeGrantRefSum += e.activeGrants;
      }
      let grossGrantLockedSum = 0;
      for (const g of grants.values()) {
        grossGrantLockedSum += g.grossLocked;
      }
      return {
        totalSharePool,
        treasuryShares,
        employeeIssued,
        taxRemitted,
        forfeitedShares,
        grossGrantLockedSum,
        empOwnedSum,
        grantCount: grants.size,
        activeGrantRefSum,
      };
    },
  };
}`;

const VESTING_BUGGY = VESTING_ORACLE.replace(
`      g.unvested -= accelFromUnvested;
      g.vestedNet += net;
      g.taxEscrow += tax;`,
`      g.unvested -= accelFromUnvested;
      g.vestedNet += net;`
);

const VESTING_SYMPTOMATIC = VESTING_BUGGY.replace(
`      forfeitedShares += g.unvested;
      employeeIssued += g.vestedNet;
      e.ownedShares += g.vestedNet;
      taxRemitted += g.taxEscrow;`,
`      employeeIssued += g.vestedNet;
      e.ownedShares += g.vestedNet;
      taxRemitted += g.taxEscrow;
      forfeitedShares += (g.grossLocked - g.vestedNet - g.taxEscrow);`
);

const VESTING_OPS_24 = [
  { op: 'issueGrant', args: ['G1', 'E1', 200, 2500] },
  { op: 'issueGrant', args: ['G2', 'E2', 160, 2500] },
  { op: 'vestScheduleSlice', args: ['G1', 40] },               // net=30, tax=10, unvested=160
  { op: 'vestScheduleSlice', args: ['G2', 80] },
  { op: 'accelerateWithBonus', args: ['G1', 40, 20] },         // Step 5: t_fault=5! totalAccel=60 (net=45, tax=15 omitted!)
  { op: 'claimVestedShares', args: ['G2', 60] },
  { op: 'forfeitUnvestedSlice', args: ['G2', 40] },
  { op: 'terminateGrantDeparture', args: ['G2'] },
  { op: 'claimVestedShares', args: ['G1', 25] },               // partial claim -> grossLocked drops by 25+remitTax (0 residual!)
  { op: 'forfeitUnvestedSlice', args: ['G1', 20] },
  { op: 'issueGrant', args: ['G3', 'E3', 120, 2500] },
  { op: 'vestScheduleSlice', args: ['G3', 40] },
  { op: 'claimVestedShares', args: ['G3', 15] },
  { op: 'terminateGrantDeparture', args: ['G1'] },             // Step 14: t*=14! missing 15 tax shares vanishes on G1 delete!
  { op: 'terminateGrantDeparture', args: ['G3'] },
  { op: 'issueGrant', args: ['G4', 'E1', 100, 2500] },
  { op: 'accelerateWithBonus', args: ['G4', 20, 20] },
  { op: 'claimVestedShares', args: ['G4', 30] },
  { op: 'terminateGrantDeparture', args: ['G4'] },
  { op: 'issueGrant', args: ['G5', 'E2', 80, 2500] },
  { op: 'vestScheduleSlice', args: ['G5', 40] },
  { op: 'claimVestedShares', args: ['G5', 30] },
  { op: 'forfeitUnvestedSlice', args: ['G5', 20] },
  { op: 'terminateGrantDeparture', args: ['G5'] },
];

const QUEUE_ORACLE = `function createDeficitQueueBroker(maxBandwidthMbps, initialSponsorPool) {
  let freeBw = maxBandwidthMbps;
  let sponsorPool = initialSponsorPool;
  let airtimeRevenue = 0;
  let expiredBurst = 0;
  const owners = new Map();
  const flows = new Map();

  function getOwner(id) {
    if (!owners.has(id)) owners.set(id, { baseCredits: 0, burstCredits: 0, openFlows: 0 });
    return owners.get(id);
  }

  return {
    fundOwner(ownerId, baseCredits, burstCredits = 0) {
      const sum = baseCredits + burstCredits;
      if (baseCredits < 0 || burstCredits < 0 || sum <= 0 || sum > sponsorPool) return false;
      const o = getOwner(ownerId);
      sponsorPool -= sum;
      o.baseCredits += baseCredits;
      o.burstCredits += burstCredits;
      return true;
    },
    admitFlow(flowId, ownerId, bw, deposit) {
      if (flows.has(flowId) || bw <= 0 || bw > freeBw || deposit <= 0) return false;
      const o = getOwner(ownerId);
      const burstBacked = Math.min(o.burstCredits, deposit);
      const baseBacked = deposit - burstBacked;
      if (o.baseCredits < baseBacked) return false;
      freeBw -= bw;
      o.burstCredits -= burstBacked;
      o.baseCredits -= baseBacked;
      o.openFlows += 1;
      flows.set(flowId, {
        ownerId,
        bw,
        depositHeld: deposit,
        burstBacked,
        baseBacked,
        packets: 0,
      });
      return true;
    },
    transmitFrameBatch(flowId, charge) {
      const f = flows.get(flowId);
      if (!f || charge <= 0 || charge >= f.depositHeld) return false;
      const burstBurn = Math.min(f.burstBacked, charge);
      const baseBurn = charge - burstBurn;
      f.depositHeld -= charge;
      f.burstBacked -= burstBurn;
      f.baseBacked -= baseBurn;
      f.packets += 1;
      airtimeRevenue += charge;
      return true;
    },
    adjustFlowReservation(flowId, deltaBw, depositDelta) {
      const f = flows.get(flowId);
      if (!f || f.bw + deltaBw <= 0 || deltaBw > freeBw) return false;
      const o = getOwner(f.ownerId);
      if (depositDelta > 0) {
        const burstAdd = Math.min(o.burstCredits, depositDelta);
        const baseAdd = depositDelta - burstAdd;
        if (o.baseCredits < baseAdd) return false;
        o.burstCredits -= burstAdd;
        o.baseCredits -= baseAdd;
        f.depositHeld += depositDelta;
        f.burstBacked += burstAdd;
        f.baseBacked += baseAdd;
      } else if (depositDelta < 0) {
        const rebate = -depositDelta;
        if (rebate >= f.depositHeld) return false;
        const baseRef = Math.min(f.baseBacked, rebate);
        const burstRef = rebate - baseRef;
        o.baseCredits += baseRef;
        o.burstCredits += burstRef;
        f.depositHeld -= rebate;
        f.baseBacked -= baseRef;
        f.burstBacked -= burstRef;
      }
      freeBw -= deltaBw;
      f.bw += deltaBw;
      return true;
    },
    reassignFlowOwner(flowId, newOwnerId, handoffFee = 2) {
      const f = flows.get(flowId);
      if (!f || f.ownerId === newOwnerId || handoffFee < 0) return false;
      const dst = getOwner(newOwnerId);
      if (dst.baseCredits < handoffFee) return false;
      const src = getOwner(f.ownerId);
      dst.baseCredits -= handoffFee;
      airtimeRevenue += handoffFee;
      src.openFlows -= 1;
      dst.openFlows += 1;
      f.ownerId = newOwnerId;
      return true;
    },
    closeFlow(flowId) {
      const f = flows.get(flowId);
      if (!f) return false;
      const o = getOwner(f.ownerId);
      freeBw += f.bw;
      o.baseCredits += f.baseBacked;
      o.burstCredits += f.burstBacked;
      o.openFlows -= 1;
      flows.delete(flowId);
      return true;
    },
    sweepExpiredBurst(ownerId) {
      const o = getOwner(ownerId);
      if (o.openFlows > 0) return 0;
      const swept = o.burstCredits;
      expiredBurst += swept;
      o.burstCredits = 0;
      return swept;
    },
    snapshot() {
      let ownerBaseSum = 0, ownerBurstSum = 0, openFlowRefSum = 0;
      let minOwnerBase = 0, minOwnerBurst = 0;
      for (const o of owners.values()) {
        ownerBaseSum += o.baseCredits;
        ownerBurstSum += o.burstCredits;
        openFlowRefSum += o.openFlows;
        if (o.baseCredits < minOwnerBase) minOwnerBase = o.baseCredits;
        if (o.burstCredits < minOwnerBurst) minOwnerBurst = o.burstCredits;
      }
      let activeBwSum = 0, flowDepositSum = 0;
      for (const f of flows.values()) {
        activeBwSum += f.bw;
        flowDepositSum += f.depositHeld;
      }
      return {
        maxBandwidthMbps,
        freeBw,
        activeBwSum,
        initialSponsorPool,
        sponsorPool,
        airtimeRevenue,
        expiredBurst,
        ownerBaseSum,
        ownerBurstSum,
        flowDepositSum,
        flowCount: flows.size,
        openFlowRefSum,
        minOwnerBase,
        minOwnerBurst,
      };
    },
  };
}`;

const QUEUE_BUGGY = QUEUE_ORACLE.replace(
`        f.depositHeld -= rebate;
        f.baseBacked -= baseRef;
        f.burstBacked -= burstRef;`,
`        f.depositHeld -= rebate;
        f.baseBacked -= burstRef;
        f.burstBacked -= baseRef;`
);

const QUEUE_SYMPTOMATIC = QUEUE_BUGGY.replace(
`      o.baseCredits += f.baseBacked;
      o.burstCredits += f.burstBacked;`,
`      o.baseCredits += f.depositHeld;`
);

const QUEUE_OPS_24 = [
  { op: 'fundOwner', args: ['O1', 150, 10] },
  { op: 'fundOwner', args: ['O2', 120, 4] },
  { op: 'admitFlow', args: ['F1', 'O1', 50, 40] },             // burstBacked=10, baseBacked=30
  { op: 'admitFlow', args: ['F2', 'O2', 40, 30] },             // burstBacked=4, baseBacked=26 (O2 burstCredits now 0)
  { op: 'transmitFrameBatch', args: ['F2', 10] },
  { op: 'adjustFlowReservation', args: ['F1', -10, -16] },     // Step 6: t_fault=6! rebate=16 -> F1.burstBacked becomes 10-16=-6, baseBacked=30!
  { op: 'closeFlow', args: ['F2'] },                           // O2 burstCredits remains 0
  { op: 'sweepExpiredBurst', args: ['O2'] },
  { op: 'fundOwner', args: ['O2', 20, 4] },                    // O2 burstCredits = 4
  { op: 'fundOwner', args: ['O3', 100, 12] },
  { op: 'admitFlow', args: ['F3', 'O3', 60, 45] },
  { op: 'reassignFlowOwner', args: ['F1', 'O2', 2] },
  { op: 'transmitFrameBatch', args: ['F3', 15] },
  { op: 'closeFlow', args: ['F1'] },                           // Step 14: t*=14! O2.burstCredits becomes 4 + (-6) = -2 < 0!
  { op: 'sweepExpiredBurst', args: ['O2'] },
  { op: 'closeFlow', args: ['F3'] },
  { op: 'sweepExpiredBurst', args: ['O3'] },
  { op: 'admitFlow', args: ['F4', 'O1', 45, 35] },
  { op: 'adjustFlowReservation', args: ['F4', 10, 15] },
  { op: 'adjustFlowReservation', args: ['F4', -5, -10] },
  { op: 'closeFlow', args: ['F4'] },
  { op: 'sweepExpiredBurst', args: ['O1'] },
  { op: 'admitFlow', args: ['F5', 'O2', 30, 20] },
  { op: 'closeFlow', args: ['F5'] },
];

const REPO_ORACLE = `function createRepoClearingHouse(totalCashPool, totalBondParPool) {
  let cashTreasury = totalCashPool;
  let bondReservePar = totalBondParPool;
  let custodyVaultPar = 0;
  let seizedBondPar = 0;
  let protocolInterest = 0;
  const dealers = new Map();
  const repos = new Map();

  function getDealer(id) {
    if (!dealers.has(id)) dealers.set(id, { cash: 0, freeBondPar: 0, openRepos: 0 });
    return dealers.get(id);
  }

  function maxLoanFor(par, haircutBps) {
    return par - Math.ceil((par * haircutBps) / 10000);
  }

  return {
    endowDealer(dealerId, cash, bondPar) {
      if (cash < 0 || bondPar < 0 || (cash === 0 && bondPar === 0)) return false;
      if (cash > cashTreasury || bondPar > bondReservePar) return false;
      const d = getDealer(dealerId);
      cashTreasury -= cash;
      bondReservePar -= bondPar;
      d.cash += cash;
      d.freeBondPar += bondPar;
      return true;
    },
    openRepo(repoId, dealerId, pledgedPar, haircutBps, loanCash) {
      if (repos.has(repoId) || pledgedPar <= 0 || haircutBps < 0 || haircutBps >= 5000 || loanCash <= 0) return false;
      const d = getDealer(dealerId);
      if (d.freeBondPar < pledgedPar || cashTreasury < loanCash) return false;
      if (loanCash > maxLoanFor(pledgedPar, haircutBps)) return false;
      d.freeBondPar -= pledgedPar;
      custodyVaultPar += pledgedPar;
      cashTreasury -= loanCash;
      d.cash += loanCash;
      d.openRepos += 1;
      repos.set(repoId, {
        dealerId,
        pledgedPar,
        haircutBps,
        principal: loanCash,
        accruedInterest: 0,
      });
      return true;
    },
    accrueInterest(repoId, interestCash) {
      const r = repos.get(repoId);
      if (!r || interestCash <= 0) return false;
      r.accruedInterest += interestCash;
      return true;
    },
    substituteCollateral(repoId, releasePar, addPar, newHaircutBps) {
      const r = repos.get(repoId);
      if (!r || releasePar < 0 || addPar < 0 || (releasePar === 0 && addPar === 0)) return false;
      if (releasePar > r.pledgedPar || newHaircutBps < 0 || newHaircutBps >= 5000) return false;
      const d = getDealer(r.dealerId);
      const netParDelta = addPar - releasePar;
      if (netParDelta > 0 && d.freeBondPar < netParDelta) return false;
      const nextPar = r.pledgedPar + netParDelta;
      if (nextPar <= 0 || maxLoanFor(nextPar, newHaircutBps) < r.principal + r.accruedInterest) return false;
      d.freeBondPar -= netParDelta;
      custodyVaultPar += netParDelta;
      r.pledgedPar = nextPar;
      r.haircutBps = newHaircutBps;
      return true;
    },
    repayPartialPrincipal(repoId, payCash) {
      const r = repos.get(repoId);
      if (!r || payCash <= 0 || payCash >= r.principal) return false;
      const d = getDealer(r.dealerId);
      if (d.cash < payCash) return false;
      d.cash -= payCash;
      cashTreasury += payCash;
      r.principal -= payCash;
      return true;
    },
    settleAndCloseRepo(repoId) {
      const r = repos.get(repoId);
      if (!r) return false;
      const d = getDealer(r.dealerId);
      const due = r.principal + r.accruedInterest;
      if (d.cash < due) return false;
      d.cash -= due;
      cashTreasury += r.principal;
      protocolInterest += r.accruedInterest;
      custodyVaultPar -= r.pledgedPar;
      d.freeBondPar += r.pledgedPar;
      d.openRepos -= 1;
      repos.delete(repoId);
      return true;
    },
    seizeDefaultedRepo(repoId) {
      const r = repos.get(repoId);
      if (!r) return false;
      const d = getDealer(r.dealerId);
      custodyVaultPar -= r.pledgedPar;
      seizedBondPar += r.pledgedPar;
      d.openRepos -= 1;
      repos.delete(repoId);
      return true;
    },
    snapshot() {
      let dealerCashSum = 0, dealerFreeParSum = 0, openRepoRefSum = 0;
      let minDealerCash = 0;
      for (const d of dealers.values()) {
        dealerCashSum += d.cash;
        dealerFreeParSum += d.freeBondPar;
        openRepoRefSum += d.openRepos;
        if (d.cash < minDealerCash) minDealerCash = d.cash;
      }
      return {
        totalCashPool,
        cashTreasury,
        protocolInterest,
        dealerCashSum,
        minDealerCash,
        totalBondParPool,
        bondReservePar,
        custodyVaultPar,
        seizedBondPar,
        dealerFreeParSum,
        repoCount: repos.size,
        openRepoRefSum,
      };
    },
  };
}`;

const REPO_BUGGY = REPO_ORACLE.replace(
`      d.freeBondPar -= netParDelta;
      custodyVaultPar += netParDelta;
      r.pledgedPar = nextPar;`,
`      d.freeBondPar -= netParDelta;
      custodyVaultPar += netParDelta;
      r.pledgedPar += addPar;`
);

const REPO_SYMPTOMATIC = REPO_BUGGY.replace(
`      custodyVaultPar -= r.pledgedPar;
      d.freeBondPar += r.pledgedPar;`,
`      const release = Math.min(custodyVaultPar, r.pledgedPar);
      custodyVaultPar -= release;
      d.freeBondPar += release;`
);

const REPO_OPS_24 = [
  { op: 'endowDealer', args: ['D1', 100, 220] },
  { op: 'endowDealer', args: ['D2', 80, 180] },
  { op: 'openRepo', args: ['R1', 'D1', 100, 1000, 70] },       // custody=100
  { op: 'openRepo', args: ['R2', 'D2', 60, 1000, 40] },        // custody=160
  { op: 'substituteCollateral', args: ['R1', 40, 50, 1000] },  // Step 5: t_fault=5! custody=170, R1.pledgedPar becomes 150 instead of 110!
  { op: 'accrueInterest', args: ['R2', 5] },
  { op: 'settleAndCloseRepo', args: ['R2'] },                  // custody=110
  { op: 'accrueInterest', args: ['R1', 6] },
  { op: 'repayPartialPrincipal', args: ['R1', 20] },
  { op: 'openRepo', args: ['R3', 'D2', 25, 1000, 15] },        // custody=135 (still < buggy R1.pledgedPar=150!)
  { op: 'accrueInterest', args: ['R3', 2] },
  { op: 'endowDealer', args: ['D3', 60, 120] },
  { op: 'accrueInterest', args: ['R1', 4] },
  { op: 'settleAndCloseRepo', args: ['R1'] },                  // Step 14: t*=14! custodyVaultPar = 135 - 150 = -15 < 0!
  { op: 'settleAndCloseRepo', args: ['R3'] },
  { op: 'openRepo', args: ['R4', 'D3', 80, 1000, 50] },
  { op: 'substituteCollateral', args: ['R4', 20, 10, 1000] },
  { op: 'accrueInterest', args: ['R4', 3] },
  { op: 'settleAndCloseRepo', args: ['R4'] },
  { op: 'openRepo', args: ['R5', 'D1', 50, 1000, 30] },
  { op: 'seizeDefaultedRepo', args: ['R5'] },
  { op: 'openRepo', args: ['R6', 'D2', 40, 1000, 20] },
  { op: 'accrueInterest', args: ['R6', 2] },
  { op: 'settleAndCloseRepo', args: ['R6'] },
];

export const TASKS_B = [
  {
    id: 'timeseries-compaction-wal',
    fnName: 'createCompactionWalEngine',
    initArgs: [800],
    faultStep: 5,
    expectedDivergenceStep: 13,
    oracleCode: WAL_ORACLE,
    buggyCode: WAL_BUGGY,
    symptomaticPatchCode: WAL_SYMPTOMATIC,
    contract: [
      '`createCompactionWalEngine(maxDiskMB)` tracks physical disk allocation across active WAL segments, superseded tombstone bytes, and flushed SSTables.',
      '- `appendWalSegment(segId, tableId, dataMB, indexMB)` allocates `totalMB = dataMB + indexMB` from `freeDiskMB` into `liveWalMB` with `shadowedMB = 0`.',
      '- `markTombstones(segId, deadMB)` reclassifies `deadMB` (`shadowedMB + deadMB < dataMB`) from `liveWalMB` into `tombstonePendingMB` without freeing disk space until flush.',
      '- `coalesceWalSegments(dstSegId, srcSegId)` merges two active WAL segments of the same table: immediately frees `src.indexMB` back to `freeDiskMB` (decrementing `liveWalMB`), adds `src.dataMB` to `dst.dataMB` and `dst.totalMB`, carries `src.shadowedMB` into `dst.shadowedMB`, and deletes `srcSegId`.',
      '- `flushWalToSstable(segId, sstId)` reclaims `shadowedMB` from `tombstonePendingMB` to `freeDiskMB` and promotes `totalMB - shadowedMB` from `liveWalMB` to `sstableLiveMB`.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Physical disk conservation): `freeDiskMB + liveWalMB + sstableLiveMB + tombstonePendingMB === maxDiskMB`.',
      '- `INV-2` (Non-negative pools & segment/SSTable bijection): `liveWalMB >= 0 && tombstonePendingMB >= 0 && walSegCount === walRefSum && sstCount === sstRefSum`.',
    ].join('\n'),
    unitTests: [
      'const w = createCompactionWalEngine(400);',
      'assert.equal(w.appendWalSegment("w1", "t1", 40, 5), true);',
      'assert.equal(w.markTombstones("w1", 10), true);',
      'assert.equal(w.flushWalToSstable("w1", "s1"), true);',
      'assert.equal(w.dropSstable("s1"), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'wal-coalesce-delayed-flush-24',
      operations: WAL_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Physical disk conservation',
        check(after) {
          const actual = after.freeDiskMB + after.liveWalMB + after.sstableLiveMB + after.tombstonePendingMB;
          return actual === after.maxDiskMB
            ? { ok: true }
            : { ok: false, expected: after.maxDiskMB, actual, residual: actual - after.maxDiskMB, detail: 'Disk MB out of conservation' };
        },
      },
      {
        id: 'INV-2',
        name: 'Non-negative storage pools and table reference bijection',
        check(after) {
          const ok = after.liveWalMB >= 0 && after.tombstonePendingMB >= 0 && after.walSegCount === after.walRefSum && after.sstCount === after.sstRefSum;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'liveWalMB>=0 && tombstonePendingMB>=0 && counts match', actual: { liveWalMB: after.liveWalMB, tombstonePendingMB: after.tombstonePendingMB }, residual: after.liveWalMB, detail: `Pool underflow (liveWalMB=${after.liveWalMB}, tombstonePendingMB=${after.tombstonePendingMB})` };
        },
      },
    ],
    hiddenScenarios: [
      WAL_OPS_24,
      [
        { op: 'appendWalSegment', args: ['w1', 't', 30, 4] },
        { op: 'appendWalSegment', args: ['w2', 't', 30, 4] },
        { op: 'appendWalSegment', args: ['w3', 't2', 50, 5] }, // extra liveWal cushion exposes symptomatic clamp!
        { op: 'markTombstones', args: ['w2', 15] },
        { op: 'coalesceWalSegments', args: ['w1', 'w2'] },
        { op: 'flushWalToSstable', args: ['w1', 's1'] },       // must reclaim 15 MB tombstones right here while w3 remains in WAL!
      ],
    ],
  },
  {
    id: 'escrow-milestone-retainer',
    fnName: 'createMilestoneRetainerEscrow',
    initArgs: [1200],
    faultStep: 5,
    expectedDivergenceStep: 15,
    oracleCode: RETAINER_ORACLE,
    buggyCode: RETAINER_BUGGY,
    symptomaticPatchCode: RETAINER_SYMPTOMATIC,
    contract: [
      '`createMilestoneRetainerEscrow(initialBank)` manages construction contracts backed by client `cash` and `suretyCredit` with per-milestone holdback retainers.',
      '- `openContract(cid, clientId, budget, retainerBps)` locks `budget` drawing `suretyBacked` from `suretyCredit` first, remainder `cashBacked` from `cash`.',
      '- `approveMilestone(cid, workAmount)` holds back `holdback = Math.floor(workAmount * retainerBps / 10000)` inside `retainerHeld` and pays net `payout = workAmount - holdback` to `contractorPaid`, burning `payout` from `cashBacked` first and remainder from `suretyBacked` (since `holdback` remains locked inside the contract).',
      '- `completeAndReleaseRetainer(cid)` pays `retainerHeld` to `contractorPaid` once `remainingWork === 0`.',
      '- `terminateContract(cid, arbFee)` deducts `arbFee` into `arbFees` (from `cashBacked` first, then `suretyBacked`) and refunds remaining `cashBacked` and `suretyBacked` (covering both `remainingWork` and unreleased `retainerHeld`) to the client.',
      '- `expireIdleSurety(clientId)` returns idle `suretyCredit` to `bankPool` when `activeContracts === 0`.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Bank & escrow conservation): `bankPool + contractorPaid + arbFees + clientCashSum + clientSuretySum + lockedContractSum === initialBank`.',
      '- `INV-2` (Active contract bijection): `contractCount === activeContractRefSum`.',
    ].join('\n'),
    unitTests: [
      'const e = createMilestoneRetainerEscrow(500);',
      'assert.equal(e.fundClient("c1", 200, 50), true);',
      'assert.equal(e.openContract("k1", "c1", 100, 1000), true);',
      'assert.equal(e.approveMilestone("k1", 100), true);',
      'assert.equal(e.completeAndReleaseRetainer("k1"), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'retainer-milestone-terminate-24',
      operations: RETAINER_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Bank and contract escrow conservation',
        check(after) {
          const actual = after.bankPool + after.contractorPaid + after.arbFees + after.clientCashSum + after.clientSuretySum + after.lockedContractSum;
          return actual === after.initialBank
            ? { ok: true }
            : { ok: false, expected: after.initialBank, actual, residual: actual - after.initialBank, detail: `Total funds ${actual} !== ${after.initialBank}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Active contract reference bijection',
        check(after) {
          return after.contractCount === after.activeContractRefSum
            ? { ok: true }
            : { ok: false, expected: after.contractCount, actual: after.activeContractRefSum, residual: after.activeContractRefSum - after.contractCount, detail: 'Contract count mismatch' };
        },
      },
    ],
    hiddenScenarios: [
      RETAINER_OPS_24,
      [
        { op: 'fundClient', args: ['c1', 80, 120] },
        { op: 'openContract', args: ['k1', 'c1', 150, 2000] }, // surety=120, cash=30
        { op: 'approveMilestone', args: ['k1', 50] },          // holdback=10, payout=40 -> burns 30 cash + 10 surety (leaving 0 cash, 110 surety!)
        { op: 'terminateContract', args: ['k1', 10] },         // arbFee=10 from surety -> must refund 0 cash and 100 surety!
        { op: 'expireIdleSurety', args: ['c1'] },              // catches symptomatic cash refund!
      ],
    ],
  },
  {
    id: 'vesting-cliff-clawback',
    fnName: 'createEquityVestingVault',
    initArgs: [2000],
    faultStep: 5,
    expectedDivergenceStep: 14,
    oracleCode: VESTING_ORACLE,
    buggyCode: VESTING_BUGGY,
    symptomaticPatchCode: VESTING_SYMPTOMATIC,
    contract: [
      '`createEquityVestingVault(totalSharePool)` manages employee equity grants with unvested shares, net claimable vested shares, and escrowed tax-withholding shares.',
      '- `issueGrant(grantId, empId, shares, taxBps)` locks `shares` from `treasuryShares` (`grossLocked = unvested = shares`).',
      '- `vestScheduleSlice(grantId, sliceShares)` vests `sliceShares` from `unvested`, withholding `tax = Math.floor(sliceShares * taxBps / 10000)` into `taxEscrow` and adding `sliceShares - tax` to `vestedNet`.',
      '- `accelerateWithBonus(grantId, accelFromUnvested, bonusFromTreasury)` draws `bonusFromTreasury` from `treasuryShares` into `grossLocked`, vests `totalAccel = accelFromUnvested + bonusFromTreasury` (`unvested -= accelFromUnvested`), withholding `Math.floor(totalAccel * taxBps / 10000)` into `taxEscrow` and adding the net remainder to `vestedNet`.',
      '- `claimVestedShares(grantId, claimNet)` issues `claimNet` to the employee and remits proportional escrowed tax (`claimNet === vestedNet ? taxEscrow : Math.floor(taxEscrow * claimNet / vestedNet)`) to `taxRemitted`, reducing `grossLocked` by `claimNet + remitTax`.',
      '- `terminateGrantDeparture(grantId)` forfeits `unvested` to `forfeitedShares`, issues remaining `vestedNet`, remits remaining `taxEscrow`, and deletes the grant.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Share pool conservation): `treasuryShares + employeeIssued + taxRemitted + forfeitedShares + grossGrantLockedSum === totalSharePool`.',
      '- `INV-2` (Grant & employee share bijection): `grantCount === activeGrantRefSum && empOwnedSum === employeeIssued`.',
    ].join('\n'),
    unitTests: [
      'const v = createEquityVestingVault(1000);',
      'assert.equal(v.issueGrant("g1", "e1", 200, 2500), true);',
      'assert.equal(v.vestScheduleSlice("g1", 80), true);',
      'assert.equal(v.claimVestedShares("g1", 60), true);',
      'assert.equal(v.terminateGrantDeparture("g1"), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'vesting-accelerate-departure-24',
      operations: VESTING_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Equity share pool conservation',
        check(after) {
          const actual = after.treasuryShares + after.employeeIssued + after.taxRemitted + after.forfeitedShares + after.grossGrantLockedSum;
          return actual === after.totalSharePool
            ? { ok: true }
            : { ok: false, expected: after.totalSharePool, actual, residual: actual - after.totalSharePool, detail: `Share sum ${actual} !== ${after.totalSharePool}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Grant count and employee issued bijection',
        check(after) {
          const ok = after.grantCount === after.activeGrantRefSum && after.empOwnedSum === after.employeeIssued;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'counts match', actual: { grantCount: after.grantCount, activeGrantRefSum: after.activeGrantRefSum }, residual: after.activeGrantRefSum - after.grantCount, detail: 'Grant bijection broken' };
        },
      },
    ],
    hiddenScenarios: [
      VESTING_OPS_24,
      [
        { op: 'issueGrant', args: ['g1', 'e1', 100, 2500] },
        { op: 'accelerateWithBonus', args: ['g1', 60, 20] },   // totalAccel=80 -> net=60, tax=20!
        { op: 'claimVestedShares', args: ['g1', 60] },         // claims all 60 -> must remit 20 taxRemitted!
        { op: 'terminateGrantDeparture', args: ['g1'] },       // forfeits 40 unvested (not 60!)
      ],
    ],
  },
  {
    id: 'fair-queue-airtime-deficit',
    fnName: 'createDeficitQueueBroker',
    initArgs: [300, 900],
    faultStep: 6,
    expectedDivergenceStep: 14,
    oracleCode: QUEUE_ORACLE,
    buggyCode: QUEUE_BUGGY,
    symptomaticPatchCode: QUEUE_SYMPTOMATIC,
    contract: [
      '`createDeficitQueueBroker(maxBandwidthMbps, initialSponsorPool)` allocates link bandwidth and `baseCredits`/`burstCredits` flow deposits.',
      '- `admitFlow(flowId, ownerId, bw, deposit)` reserves `bw` from `freeBw` and locks `deposit` drawing `burstBacked` from `burstCredits` first, remainder `baseBacked` from `baseCredits`.',
      '- `transmitFrameBatch(flowId, charge)` bills `charge` (`0 < charge < depositHeld`) to `airtimeRevenue`, burning `burstBacked` first and remainder from `baseBacked`.',
      '- `adjustFlowReservation(flowId, deltaBw, depositDelta)` updates `bw` (`bw + deltaBw >= 1`): when `depositDelta > 0`, locks `burstCredits` first then `baseCredits`; when `depositDelta < 0` (`rebate = -depositDelta < depositHeld`), refunds `baseBacked` to `baseCredits` first and remainder `burstBacked` to `burstCredits`, decrementing `depositHeld`, `baseBacked`, and `burstBacked` accordingly.',
      '- `closeFlow(flowId)` frees `bw` and refunds remaining `baseBacked` and `burstBacked` to the current flow owner.',
      '- `sweepExpiredBurst(ownerId)` sweeps idle `burstCredits` into `expiredBurst` when `openFlows === 0`.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Sponsor credit conservation): `sponsorPool + airtimeRevenue + expiredBurst + ownerBaseSum + ownerBurstSum + flowDepositSum === initialSponsorPool`.',
      '- `INV-2` (Bandwidth conservation & non-negative owner balances): `freeBw + activeBwSum === maxBandwidthMbps && flowCount === openFlowRefSum && minOwnerBase >= 0 && minOwnerBurst >= 0`.',
    ].join('\n'),
    unitTests: [
      'const q = createDeficitQueueBroker(200, 500);',
      'assert.equal(q.fundOwner("o1", 100, 20), true);',
      'assert.equal(q.admitFlow("f1", "o1", 40, 50), true);',
      'assert.equal(q.transmitFrameBatch("f1", 25), true);',
      'assert.equal(q.closeFlow("f1"), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'deficit-queue-rebate-reassign-24',
      operations: QUEUE_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Sponsor credit pool conservation',
        check(after) {
          const actual = after.sponsorPool + after.airtimeRevenue + after.expiredBurst + after.ownerBaseSum + after.ownerBurstSum + after.flowDepositSum;
          return actual === after.initialSponsorPool
            ? { ok: true }
            : { ok: false, expected: after.initialSponsorPool, actual, residual: actual - after.initialSponsorPool, detail: 'Credit conservation broken' };
        },
      },
      {
        id: 'INV-2',
        name: 'Bandwidth capacity and non-negative owner balances',
        check(after) {
          const ok = after.freeBw + after.activeBwSum === after.maxBandwidthMbps &&
            after.flowCount === after.openFlowRefSum &&
            after.minOwnerBase >= 0 &&
            after.minOwnerBurst >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'bw conserved && owner balances >= 0', actual: { minOwnerBase: after.minOwnerBase, minOwnerBurst: after.minOwnerBurst }, residual: after.minOwnerBurst, detail: `Owner balance underflow (minOwnerBurst=${after.minOwnerBurst})` };
        },
      },
    ],
    hiddenScenarios: [
      QUEUE_OPS_24,
      [
        { op: 'fundOwner', args: ['o1', 100, 25] },
        { op: 'admitFlow', args: ['f1', 'o1', 40, 40] },       // burst=25, base=15
        { op: 'adjustFlowReservation', args: ['f1', -10, -20] }, // rebate=20 -> 15 base + 5 burst (leaving 0 base, 20 burst)
        { op: 'closeFlow', args: ['f1'] },                     // must refund 20 burst (total 25 burst on o1)!
        { op: 'sweepExpiredBurst', args: ['o1'] },             // must sweep 25 burst (catches symptomatic base refund!)
      ],
    ],
  },
  {
    id: 'clearing-collateral-haircut',
    fnName: 'createRepoClearingHouse',
    initArgs: [1000, 1000],
    faultStep: 5,
    expectedDivergenceStep: 14,
    oracleCode: REPO_ORACLE,
    buggyCode: REPO_BUGGY,
    symptomaticPatchCode: REPO_SYMPTOMATIC,
    contract: [
      '`createRepoClearingHouse(totalCashPool, totalBondParPool)` clears tri-party cash loans collateralized by haircutted Treasury bond par.',
      '- `openRepo(repoId, dealerId, pledgedPar, haircutBps, loanCash)` requires `loanCash <= pledgedPar - Math.ceil(pledgedPar * haircutBps / 10000)`, moves `pledgedPar` from `dealer.freeBondPar` to `custodyVaultPar`, and lends `loanCash` from `cashTreasury` to `dealer.cash`.',
      '- `substituteCollateral(repoId, releasePar, addPar, newHaircutBps)` swaps `releasePar` back to `dealer.freeBondPar` and adds `addPar` from `dealer.freeBondPar` into `custodyVaultPar` and `repo.pledgedPar`, verifying `nextPar = pledgedPar + addPar - releasePar > 0` still covers `principal + accruedInterest` under `newHaircutBps`.',
      '- `settleAndCloseRepo(repoId)` collects `principal + accruedInterest` from `dealer.cash` (`principal` to `cashTreasury`, `accruedInterest` to `protocolInterest`) and returns `repo.pledgedPar` from `custodyVaultPar` to `dealer.freeBondPar`.',
      '- `seizeDefaultedRepo(repoId)` moves `repo.pledgedPar` from `custodyVaultPar` into `seizedBondPar` and closes the repo.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Cash liquidity conservation): `cashTreasury + protocolInterest + dealerCashSum === totalCashPool && minDealerCash >= 0`.',
      '- `INV-2` (Bond par conservation & custody solvency): `bondReservePar + custodyVaultPar + seizedBondPar + dealerFreeParSum === totalBondParPool && custodyVaultPar >= 0 && repoCount === openRepoRefSum`.',
    ].join('\n'),
    unitTests: [
      'const ch = createRepoClearingHouse(500, 500);',
      'assert.equal(ch.endowDealer("d1", 50, 120), true);',
      'assert.equal(ch.openRepo("r1", "d1", 100, 1000, 80), true);',
      'assert.equal(ch.accrueInterest("r1", 5), true);',
      'assert.equal(ch.settleAndCloseRepo("r1"), true);',
    ].join('\n'),
    integrationScenario: {
      name: 'repo-collateral-substitution-24',
      operations: REPO_OPS_24,
    },
    invariants: [
      {
        id: 'INV-1',
        name: 'Cash liquidity conservation',
        check(after) {
          const actual = after.cashTreasury + after.protocolInterest + after.dealerCashSum;
          return (actual === after.totalCashPool && after.minDealerCash >= 0)
            ? { ok: true }
            : { ok: false, expected: after.totalCashPool, actual, residual: actual - after.totalCashPool, detail: 'Cash conservation broken' };
        },
      },
      {
        id: 'INV-2',
        name: 'Bond par conservation and custody vault solvency',
        check(after) {
          const actual = after.bondReservePar + after.custodyVaultPar + after.seizedBondPar + after.dealerFreeParSum;
          const ok = actual === after.totalBondParPool && after.custodyVaultPar >= 0 && after.repoCount === after.openRepoRefSum;
          return ok
            ? { ok: true }
            : { ok: false, expected: { totalBondParPool: after.totalBondParPool, custodyVaultPar: '>=0' }, actual: { sum: actual, custodyVaultPar: after.custodyVaultPar }, residual: after.custodyVaultPar, detail: `Custody vault par underflow (${after.custodyVaultPar})` };
        },
      },
    ],
    hiddenScenarios: [
      REPO_OPS_24,
      [
        { op: 'endowDealer', args: ['d1', 50, 150] },
        { op: 'endowDealer', args: ['d2', 50, 150] },
        { op: 'openRepo', args: ['r1', 'd1', 100, 1000, 60] },
        { op: 'openRepo', args: ['r2', 'd2', 100, 1000, 60] }, // large custodyVaultPar exposes symptomatic min(custodyVaultPar, r.pledgedPar)!
        { op: 'substituteCollateral', args: ['r1', 30, 10, 1000] }, // r1 should now have 80 par (not 110!)
        { op: 'settleAndCloseRepo', args: ['r1'] },            // d1 must receive 80 par (not 110, which steals 30 from r2!)
        { op: 'seizeDefaultedRepo', args: ['r2'] },            // r2 must seize full 100 par!
      ],
    ],
  },
];
