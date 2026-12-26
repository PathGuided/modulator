// Six paired (-bug, -ok) branching control-flow modules (12 tasks total) for weakest-precondition-backward.
// check.mjs verifies the following expectations on a fixed grid of legal inputs per module:
// - Every `*-ok` module has 0 violations across all 6 invariants I1..I6.
// - Every `*-bug` module has >0 violations on UNIQUELY its target invariant (and 0 violations on all 5 other invariants),
//   with the 6 families uniformly covering I1, I2, I3, I4, I5, and I6 (one invariant per family).
import vm from 'node:vm';

// ---------------------------------------------------------------------------
// Family 1: Distributed Consensus Lease & Epoch Fencing (target bug: I3)
// ---------------------------------------------------------------------------
const QUORUM_LEASE_SPEC = `### Input Preconditions (guaranteed for all legal calls \`processLeaseCommand(cmd, cluster)\`)
- \`cluster.epoch >= 1\`, \`cluster.clock >= 0\`, \`cluster.maxIssuedToken >= 0\` (integers).
- \`cluster.activeVotes >= 1\`, \`cluster.standbyVotes >= 0\`, \`cluster.quarantinedVotes >= 0\`, and \`cluster.totalNodes === cluster.activeVotes + cluster.standbyVotes + cluster.quarantinedVotes\` (\`3 <= cluster.totalNodes <= 15\`).
- \`cluster.leaseHolder\` is either \`null\` or an integer node ID \`0..9\`; \`cluster.leaseExpiry >= 0\`; \`cluster.witnessCount\` is in \`0..cluster.totalNodes\`.
- Whenever entry \`cluster.leaseHolder !== null\`, entry \`cluster.witnessCount >= Math.floor(cluster.totalNodes / 2) + 1\` and entry \`cluster.leaseExpiry > cluster.clock\`.
- \`cluster.degraded\` is boolean; \`cluster.maxDegradedTtl\` is an integer \`2..10\`; if entry \`cluster.degraded === true\` and \`cluster.leaseHolder !== null\`, \`cluster.leaseExpiry - cluster.clock <= cluster.maxDegradedTtl\`.
- \`cmd.type\` is \`"acquire"\`, \`"renew"\`, \`"reconfigure"\`, or \`"stepdown"\`; \`cmd.epoch >= 1\`; \`cmd.advanceClock\` in \`0..6\`; \`cmd.nodeId\` in \`0..9\`; \`cmd.ttl\` in \`2..12\`; \`cmd.votesGranted\` in \`1..12\`; \`cmd.joinNodes\` in \`0..4\`; \`cmd.evictWitnesses\` in \`0..3\`; \`cmd.healQuarantined\` in \`0..3\`; \`cmd.markDegraded\` is boolean.

### Required Postcondition Invariants (must hold after EVERY legal call \`res = processLeaseCommand(cmd, cluster)\`)
- **I1 (Rejected-Command Atomicity):** Whenever \`res.ok === false\`, \`res.fencedToken === null\` AND every field of \`cluster\` (\`epoch\`, \`clock\`, \`maxIssuedToken\`, \`activeVotes\`, \`standbyVotes\`, \`quarantinedVotes\`, \`totalNodes\`, \`leaseHolder\`, \`leaseExpiry\`, \`witnessCount\`, \`degraded\`, \`maxDegradedTtl\`) equals its exact entry value.
- **I2 (Epoch Monotonicity):** If entry \`cmd.epoch < entryCluster.epoch\`, then \`res.ok === false\`; after every call, \`cluster.epoch >= entryCluster.epoch\`.
- **I3 (Active-Lease Majority Quorum & Liveness):** Whenever \`cluster.leaseHolder !== null\` after the call, \`cluster.witnessCount >= Math.floor(cluster.totalNodes / 2) + 1\` AND \`cluster.leaseExpiry > cluster.clock\`.
- **I4 (Node Membership Accounting):** \`cluster.activeVotes + cluster.standbyVotes + cluster.quarantinedVotes === cluster.totalNodes\`, with \`cluster.activeVotes >= 1\`, \`cluster.standbyVotes >= 0\`, \`cluster.quarantinedVotes >= 0\`, and \`0 <= cluster.witnessCount <= cluster.totalNodes\`.
- **I5 (Fencing-Token Monotonicity):** Whenever \`res.fencedToken !== null\`, \`res.ok === true\`, \`res.fencedToken > entryCluster.maxIssuedToken\`, and \`cluster.maxIssuedToken === res.fencedToken\`.
- **I6 (Degraded-Mode TTL Cap):** Whenever \`cluster.degraded === true\` and \`cluster.leaseHolder !== null\` after the call, \`cluster.leaseExpiry - cluster.clock <= cluster.maxDegradedTtl\`.`;

function makeQuorumLeaseSource(isBuggy) {
  const reconfigQuorumBlock = isBuggy
    ? `    if (cmd.evictWitnesses > 0) {
      if ( cmd.evictWitnesses > ws.witnessCount || cmd.evictWitnesses >= ws.activeVotes ) {
        return { ok: false, code: "cannot_evict_all_active", fencedToken: null };
      }
      ws.witnessCount -= cmd.evictWitnesses;
      ws.activeVotes -= cmd.evictWitnesses;
      ws.quarantinedVotes += cmd.evictWitnesses;
      if (ws.leaseHolder !== null && ws.witnessCount < majorityNeeded(ws.totalNodes)) {
        revokeActiveLease(ws);
      }
    }`
    : `    if (cmd.evictWitnesses > 0) {
      if ( cmd.evictWitnesses > ws.witnessCount || cmd.evictWitnesses >= ws.activeVotes ) {
        return { ok: false, code: "cannot_evict_all_active", fencedToken: null };
      }
      ws.witnessCount -= cmd.evictWitnesses;
      ws.activeVotes -= cmd.evictWitnesses;
      ws.quarantinedVotes += cmd.evictWitnesses;
    }
    if (ws.leaseHolder !== null && ws.witnessCount < majorityNeeded(ws.totalNodes)) {
      revokeActiveLease(ws);
    }`;

  return `function majorityNeeded(totalNodes) {
  return Math.floor(totalNodes / 2) + 1;
}

function clampLeaseTtl(rawTtl, degraded, maxDegradedTtl) {
  const positive = Math.max(1, rawTtl);
  return degraded ? Math.min(positive, maxDegradedTtl) : positive;
}

function revokeActiveLease(ws) {
  ws.leaseHolder = null;
  ws.leaseExpiry = ws.clock;
  ws.witnessCount = 0;
}

function advanceClusterClock(ws, delta, nextEpoch, forceDegraded) {
  ws.clock += Math.max(0, delta);
  if (nextEpoch > ws.epoch) {
    ws.epoch = nextEpoch;
    if (ws.leaseHolder !== null) {
      revokeActiveLease(ws);
    }
  }
  if (ws.leaseHolder !== null && ws.leaseExpiry <= ws.clock) {
    revokeActiveLease(ws);
  }
  if (forceDegraded && !ws.degraded) {
    ws.degraded = true;
    if (ws.leaseHolder !== null) {
      const maxExp = ws.clock + ws.maxDegradedTtl;
      if (ws.leaseExpiry > maxExp) {
        ws.leaseExpiry = maxExp;
      }
    }
  }
}

function processLeaseCommand(cmd, cluster) {
  if (cmd.epoch < cluster.epoch) {
    return { ok: false, code: "stale_epoch", fencedToken: null };
  }

  const ws = {
    epoch: cluster.epoch,
    clock: cluster.clock,
    maxIssuedToken: cluster.maxIssuedToken,
    activeVotes: cluster.activeVotes,
    standbyVotes: cluster.standbyVotes,
    quarantinedVotes: cluster.quarantinedVotes,
    totalNodes: cluster.totalNodes,
    leaseHolder: cluster.leaseHolder,
    leaseExpiry: cluster.leaseExpiry,
    witnessCount: cluster.witnessCount,
    degraded: cluster.degraded,
    maxDegradedTtl: cluster.maxDegradedTtl,
  };

  advanceClusterClock(ws, cmd.advanceClock, cmd.epoch, cmd.markDegraded);
  let issuedToken = null;

  if (cmd.type === "acquire") {
    if (ws.leaseHolder !== null && ws.leaseHolder !== cmd.nodeId) {
      return { ok: false, code: "lease_busy", fencedToken: null };
    }
    const usableVotes = Math.min(cmd.votesGranted, ws.activeVotes + ws.standbyVotes);
    const promote = Math.max(0, usableVotes - ws.activeVotes);
    if (promote > 0) {
      ws.standbyVotes -= promote;
      ws.activeVotes += promote;
    }
    if (usableVotes < majorityNeeded(ws.totalNodes)) {
      return { ok: false, code: "quorum_shortfall", fencedToken: null };
    }
    const effTtl = clampLeaseTtl(cmd.ttl, ws.degraded, ws.maxDegradedTtl);
    ws.leaseHolder = cmd.nodeId;
    ws.witnessCount = usableVotes;
    ws.leaseExpiry = ws.clock + effTtl;
    ws.maxIssuedToken += 1;
    issuedToken = ws.maxIssuedToken;
  } else if (cmd.type === "renew") {
    if (ws.leaseHolder === null || ws.leaseHolder !== cmd.nodeId) {
      return { ok: false, code: "not_lease_holder", fencedToken: null };
    }
    const refreshedWitnesses = Math.min(ws.activeVotes, Math.max(ws.witnessCount, cmd.votesGranted));
    if (refreshedWitnesses < majorityNeeded(ws.totalNodes)) {
      return { ok: false, code: "renew_quorum_lost", fencedToken: null };
    }
    const effTtl = clampLeaseTtl(cmd.ttl, ws.degraded, ws.maxDegradedTtl);
    ws.witnessCount = refreshedWitnesses;
    ws.leaseExpiry = ws.clock + effTtl;
  } else if (cmd.type === "reconfigure") {
    if (cmd.healQuarantined > 0) {
      const healed = Math.min(ws.quarantinedVotes, cmd.healQuarantined);
      ws.quarantinedVotes -= healed;
      ws.standbyVotes += healed;
    }
    if (cmd.joinNodes > 0) {
      ws.standbyVotes += cmd.joinNodes;
      ws.totalNodes += cmd.joinNodes;
    }
${reconfigQuorumBlock}
    if (!cmd.markDegraded && ws.quarantinedVotes === 0 && ws.standbyVotes >= 1) {
      ws.degraded = false;
    }
  } else if (cmd.type === "stepdown") {
    if (ws.leaseHolder === null || ws.leaseHolder !== cmd.nodeId) {
      return { ok: false, code: "stepdown_mismatch", fencedToken: null };
    }
    revokeActiveLease(ws);
  } else {
    return { ok: false, code: "unknown_cmd", fencedToken: null };
  }

  cluster.epoch = ws.epoch;
  cluster.clock = ws.clock;
  cluster.maxIssuedToken = ws.maxIssuedToken;
  cluster.activeVotes = ws.activeVotes;
  cluster.standbyVotes = ws.standbyVotes;
  cluster.quarantinedVotes = ws.quarantinedVotes;
  cluster.totalNodes = ws.totalNodes;
  cluster.leaseHolder = ws.leaseHolder;
  cluster.leaseExpiry = ws.leaseExpiry;
  cluster.witnessCount = ws.witnessCount;
  cluster.degraded = ws.degraded;
  return { ok: true, code: null, fencedToken: issuedToken };
}`;
}

function verifyQuorumLease(code) {
  const ctx = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__fn = processLeaseCommand;`, ctx);
  const fn = ctx.__fn;
  const counts = { I1: 0, I2: 0, I3: 0, I4: 0, I5: 0, I6: 0 };
  let total = 0, accepted = 0;
  for (const type of ['acquire', 'renew', 'reconfigure', 'stepdown']) {
    for (const [active, standby, quar] of [[3, 1, 0], [3, 0, 2]]) {
      const totalNodes = active + standby + quar;
      const maj = Math.floor(totalNodes / 2) + 1;
      for (const holder of [null, 1]) {
        for (const degraded of [false, true]) {
          for (const epoch of [2, 3, 4]) {
            for (const advanceClock of [0, 3]) {
              for (const joinNodes of [0, 2]) {
                for (const evictWitnesses of [0, 1]) {
                  for (const votesGranted of [2, 4]) {
                    for (const markDegraded of [false, true]) {
                      const entry = {
                        epoch: 3,
                        clock: 10,
                        maxIssuedToken: 7,
                        activeVotes: active,
                        standbyVotes: standby,
                        quarantinedVotes: quar,
                        totalNodes,
                        leaseHolder: holder,
                        leaseExpiry: holder === null ? 10 : 14,
                        witnessCount: holder === null ? 0 : maj,
                        degraded,
                        maxDegradedTtl: 4,
                      };
                      const cluster = { ...entry };
                      const cmd = {
                        type, epoch, advanceClock, nodeId: 1, ttl: 8,
                        votesGranted, joinNodes, evictWitnesses, healQuarantined: 1, markDegraded,
                      };
                      const res = fn(cmd, cluster);
                      total++;
                      if (res.ok) accepted++;
                      if (!res.ok) {
                        const same = res.fencedToken === null &&
                          Object.keys(entry).every(k => cluster[k] === entry[k]);
                        if (!same) counts.I1++;
                      }
                      if ((cmd.epoch < entry.epoch && res.ok) || cluster.epoch < entry.epoch) counts.I2++;
                      if (cluster.leaseHolder !== null &&
                          (cluster.witnessCount < Math.floor(cluster.totalNodes / 2) + 1 || cluster.leaseExpiry <= cluster.clock)) {
                        counts.I3++;
                      }
                      if (cluster.activeVotes + cluster.standbyVotes + cluster.quarantinedVotes !== cluster.totalNodes ||
                          cluster.activeVotes < 1 || cluster.standbyVotes < 0 || cluster.quarantinedVotes < 0 ||
                          cluster.witnessCount < 0 || cluster.witnessCount > cluster.totalNodes) {
                        counts.I4++;
                      }
                      if (res.fencedToken !== null &&
                          (!res.ok || res.fencedToken <= entry.maxIssuedToken || cluster.maxIssuedToken !== res.fencedToken)) {
                        counts.I5++;
                      }
                      if (cluster.degraded && cluster.leaseHolder !== null &&
                          cluster.leaseExpiry - cluster.clock > cluster.maxDegradedTtl) {
                        counts.I6++;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { total, accepted, counts };
}

// ---------------------------------------------------------------------------
// Family 2: Multi-Tranche Milestone Escrow Waterfall (target bug: I4)
// ---------------------------------------------------------------------------
const ESCROW_WATERFALL_SPEC = `### Input Preconditions (guaranteed for all legal calls \`settleMilestoneWaterfall(tx, ledger)\`)
- \`ledger.escrowPool >= 0\`, \`ledger.holdbackReserve >= 0\`, \`ledger.platformTreasury >= 0\`, \`ledger.buyerRefundPool >= 0\` (integers in \`0..500\`).
- \`ledger.maxHoldback >= ledger.holdbackReserve\` (\`10..200\`), \`ledger.grossReleased >= 0\`, \`ledger.openMilestones\` in \`0..5\`.
- Whenever entry \`ledger.openMilestones > 0\`, entry \`ledger.holdbackReserve >= Math.floor(ledger.grossReleased / 10)\`.
- \`ledger.disputed\` is boolean; \`ledger.txSeq\` is an integer \`0..30\`.
- \`tx.seq\` is an integer \`0..35\`; \`tx.kind\` is \`"release"\`, \`"clawback"\`, or \`"finalize"\`; \`tx.amount\` in \`1..250\`; \`tx.topUp\` in \`0..100\`; \`tx.completeMilestone\`, \`tx.partnerRebate\`, and \`tx.allowFeeShare\` are booleans.

### Required Postcondition Invariants (must hold after EVERY legal call \`res = settleMilestoneWaterfall(tx, ledger)\`)
- **I1 (Rejected-Tx Atomicity):** Whenever \`res.ok === false\`, \`res.payout === 0\` AND every field of \`ledger\` (\`escrowPool\`, \`holdbackReserve\`, \`platformTreasury\`, \`buyerRefundPool\`, \`maxHoldback\`, \`grossReleased\`, \`openMilestones\`, \`disputed\`, \`txSeq\`) equals its exact entry value.
- **I2 (Sequence Guard):** If entry \`tx.seq <= entryLedger.txSeq\`, then \`res.ok === false\`; whenever \`res.ok === true\`, \`ledger.txSeq === tx.seq\`.
- **I3 (Dispute Freeze on Seller Releases):** If entry \`ledger.disputed === true\` and \`(tx.kind === "release" || tx.kind === "finalize")\`, then \`res.ok === false\`.
- **I4 (Four-Bucket Dollar Conservation):** Across every call (accepted or rejected),
  \`(ledger.escrowPool + ledger.holdbackReserve + ledger.platformTreasury + ledger.buyerRefundPool + res.payout) === (entryLedger.escrowPool + entryLedger.holdbackReserve + entryLedger.platformTreasury + entryLedger.buyerRefundPool + (res.ok ? tx.topUp : 0))\`.
- **I5 (Bucket Bounds & Holdback Cap):** \`ledger.escrowPool >= 0\`, \`0 <= ledger.holdbackReserve <= ledger.maxHoldback\`, \`ledger.platformTreasury >= 0\`, \`ledger.buyerRefundPool >= 0\`, \`ledger.openMilestones >= 0\`, and \`res.payout >= 0\`.
- **I6 (Active-Contract Retainage Floor):** Whenever \`ledger.openMilestones > 0\` after the call, \`ledger.holdbackReserve >= Math.floor(ledger.grossReleased / 10)\`.`;

function makeEscrowWaterfallSource(isBuggy) {
  const holdbackCapBlock = isBuggy
    ? `    const fee = computePlatformFee(gross, tx.partnerRebate);
    const netSeller = gross - holdbackCut - fee;
    if (netSeller < 0) {
      return { ok: false, code: "negative_net_release", payout: 0 };
    }
    ws.escrow -= gross;
    ws.holdback = Math.min(ws.maxHoldback, ws.holdback + holdbackCut);
    creditFeeWithRebate(ws, fee, tx.partnerRebate);
    ws.grossReleased += gross;
    payout = netSeller;`
    : `    const fee = computePlatformFee(gross, tx.partnerRebate);
    const room = ws.maxHoldback - ws.holdback;
    const effHoldbackCut = Math.min(room, holdbackCut);
    const netSeller = gross - effHoldbackCut - fee;
    if (netSeller < 0) {
      return { ok: false, code: "negative_net_release", payout: 0 };
    }
    ws.escrow -= gross;
    ws.holdback += effHoldbackCut;
    creditFeeWithRebate(ws, fee, tx.partnerRebate);
    ws.grossReleased += gross;
    payout = netSeller;`;

  return `function computePlatformFee(gross, partnerRebate) {
  const raw = Math.max(1, Math.floor(gross / 20));
  return (partnerRebate && raw >= 2) ? raw - 1 : raw;
}

function creditFeeWithRebate(ws, fee, partnerRebate) {
  if (partnerRebate && fee >= 2) {
    const buyerShare = Math.floor(fee / 3);
    ws.buyerRefund += buyerShare;
    ws.treasury += (fee - buyerShare);
  } else {
    ws.treasury += fee;
  }
}

function requiredRetainage(grossReleased, openMilestones) {
  if (openMilestones <= 0) return 0;
  return Math.floor(grossReleased / 10);
}

function settleMilestoneWaterfall(tx, ledger) {
  if (tx.seq <= ledger.txSeq) {
    return { ok: false, code: "stale_seq", payout: 0 };
  }
  if (ledger.disputed && (tx.kind === "release" || tx.kind === "finalize")) {
    return { ok: false, code: "disputed_hold", payout: 0 };
  }

  const ws = {
    escrow: ledger.escrowPool + tx.topUp,
    holdback: ledger.holdbackReserve,
    treasury: ledger.platformTreasury,
    buyerRefund: ledger.buyerRefundPool,
    maxHoldback: ledger.maxHoldback,
    grossReleased: ledger.grossReleased,
    openMilestones: ledger.openMilestones,
  };

  let payout = 0;

  if (tx.kind === "release") {
    if (ws.openMilestones === 0) {
      return { ok: false, code: "no_open_milestones", payout: 0 };
    }
    if (tx.amount > ws.escrow) {
      return { ok: false, code: "insufficient_escrow", payout: 0 };
    }
    const gross = tx.amount;
    if (tx.completeMilestone) {
      ws.openMilestones -= 1;
    }
    const minRetainAfter = requiredRetainage(ws.grossReleased + gross, ws.openMilestones);
    if (minRetainAfter > ws.maxHoldback) {
      return { ok: false, code: "retainage_exceeds_cap", payout: 0 };
    }
    const mandatoryCut = Math.max(0, minRetainAfter - ws.holdback);
    const standardCut = ws.openMilestones > 0 ? Math.max(mandatoryCut, Math.ceil(gross / 8)) : 0;
    const holdbackCut = standardCut;

${holdbackCapBlock}

    if (ws.openMilestones === 0 && ws.holdback > 0) {
      payout += ws.holdback;
      ws.holdback = 0;
    }
  } else if (tx.kind === "clawback") {
    let rem = tx.amount;
    const floorH = requiredRetainage(ws.grossReleased, ws.openMilestones);
    const availH = Math.max(0, ws.holdback - floorH);
    const fromH = Math.min(availH, rem);
    ws.holdback -= fromH;
    rem -= fromH;

    const fromE = Math.min(ws.escrow, rem);
    ws.escrow -= fromE;
    rem -= fromE;

    if (rem > 0 && tx.allowFeeShare) {
      const maxFeeClaw = Math.min(ws.treasury, Math.floor(tx.amount / 10));
      const fromT = Math.min(maxFeeClaw, rem);
      ws.treasury -= fromT;
      rem -= fromT;
    }
    if (rem > 0) {
      return { ok: false, code: "unfunded_clawback", payout: 0 };
    }
    ws.buyerRefund += tx.amount;
  } else if (tx.kind === "finalize") {
    if (ws.openMilestones > 1) {
      return { ok: false, code: "milestones_pending", payout: 0 };
    }
    ws.openMilestones = 0;
    const closeAmt = ws.escrow;
    ws.escrow = 0;
    const closeFee = closeAmt > 0 ? Math.min(closeAmt, computePlatformFee(closeAmt, tx.partnerRebate)) : 0;
    creditFeeWithRebate(ws, closeFee, tx.partnerRebate);
    const sellerEscrowRem = closeAmt - closeFee;
    payout = sellerEscrowRem + ws.holdback;
    ws.grossReleased += closeAmt;
    ws.holdback = 0;
  } else {
    return { ok: false, code: "unknown_kind", payout: 0 };
  }

  ledger.escrowPool = ws.escrow;
  ledger.holdbackReserve = ws.holdback;
  ledger.platformTreasury = ws.treasury;
  ledger.buyerRefundPool = ws.buyerRefund;
  ledger.grossReleased = ws.grossReleased;
  ledger.openMilestones = ws.openMilestones;
  ledger.txSeq = tx.seq;
  return { ok: true, code: null, payout };
}`;
}

function verifyEscrowWaterfall(code) {
  const ctx = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__fn = settleMilestoneWaterfall;`, ctx);
  const fn = ctx.__fn;
  const counts = { I1: 0, I2: 0, I3: 0, I4: 0, I5: 0, I6: 0 };
  let total = 0, accepted = 0;
  for (const kind of ['release', 'clawback', 'finalize']) {
    for (const openMilestones of [0, 1, 2]) {
      for (const [holdback, maxHoldback] of [[12, 20], [18, 20]]) {
        for (const escrowPool of [0, 50, 100]) {
          for (const disputed of [false, true]) {
            for (const seq of [4, 5]) {
              for (const amount of [20, 48]) {
                for (const topUp of [0, 15]) {
                  for (const completeMilestone of [false, true]) {
                    for (const partnerRebate of [false, true]) {
                      const entry = {
                        escrowPool,
                        holdbackReserve: holdback,
                        platformTreasury: 14,
                        buyerRefundPool: 5,
                        maxHoldback,
                        grossReleased: 100,
                        openMilestones,
                        disputed,
                        txSeq: 4,
                      };
                      const ledger = { ...entry };
                      const tx = { seq, kind, amount, topUp, completeMilestone, partnerRebate, allowFeeShare: true };
                      const res = fn(tx, ledger);
                      total++;
                      if (res.ok) accepted++;
                      if (!res.ok) {
                        const same = res.payout === 0 && Object.keys(entry).every(k => ledger[k] === entry[k]);
                        if (!same) counts.I1++;
                      }
                      if ((tx.seq <= entry.txSeq && res.ok) || (res.ok && ledger.txSeq !== tx.seq)) counts.I2++;
                      if (entry.disputed && (tx.kind === 'release' || tx.kind === 'finalize') && res.ok) counts.I3++;
                      const lhs = ledger.escrowPool + ledger.holdbackReserve + ledger.platformTreasury + ledger.buyerRefundPool + res.payout;
                      const rhs = entry.escrowPool + entry.holdbackReserve + entry.platformTreasury + entry.buyerRefundPool + (res.ok ? tx.topUp : 0);
                      if (lhs !== rhs) counts.I4++;
                      if (ledger.escrowPool < 0 || ledger.holdbackReserve < 0 || ledger.holdbackReserve > ledger.maxHoldback ||
                          ledger.platformTreasury < 0 || ledger.buyerRefundPool < 0 || ledger.openMilestones < 0 || res.payout < 0) {
                        counts.I5++;
                      }
                      if (ledger.openMilestones > 0 && ledger.holdbackReserve < Math.floor(ledger.grossReleased / 10)) {
                        counts.I6++;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { total, accepted, counts };
}

// ---------------------------------------------------------------------------
// Family 3: Transactional Build-Artifact Cache & Retry Scheduler (target bug: I1)
// ---------------------------------------------------------------------------
const DAG_PIPELINE_SPEC = `### Input Preconditions (guaranteed for all legal calls \`scheduleStageAttempt(ev, state)\`)
- \`state.freeWorkers >= 0\`, \`state.busyWorkers >= 0\`, \`state.reservedStandby >= 0\`, and \`state.totalWorkers === state.freeWorkers + state.busyWorkers + state.reservedStandby\` (\`2..16\`).
- \`0 <= state.cacheBytes <= state.maxCacheBytes\` (\`state.maxCacheBytes\` in \`50..300\`), \`state.evictedChunks >= 0\`.
- \`state.retryBudget >= 0\` (\`0..20\`), \`state.depsReady\` is boolean, \`state.mirrorOnline\` is boolean, \`state.eventSeq\` in \`0..30\`.
- \`ev.seq\` in \`0..35\`; \`ev.op\` is \`"start"\`, \`"retry_rehydrate"\`, or \`"finish"\`; \`ev.workers\` in \`1..6\`; \`ev.chunk0Bytes\` in \`10..90\`; \`ev.chunk1Bytes\` in \`0..90\`; \`ev.allowStandbyBorrow\`, \`ev.allowCacheEvict\`, and \`ev.strictMirror\` are booleans.

### Required Postcondition Invariants (must hold after EVERY legal call \`res = scheduleStageAttempt(ev, state)\`)
- **I1 (Rejected-Event Atomicity):** Whenever \`res.accepted === false\`, \`res.allocatedWorkers === 0\` AND every field of \`state\` (\`freeWorkers\`, \`busyWorkers\`, \`reservedStandby\`, \`totalWorkers\`, \`cacheBytes\`, \`maxCacheBytes\`, \`evictedChunks\`, \`retryBudget\`, \`depsReady\`, \`mirrorOnline\`, \`eventSeq\`) equals its exact entry value.
- **I2 (Event Sequence Ordering):** If entry \`ev.seq <= entryState.eventSeq\`, then \`res.accepted === false\`; whenever \`res.accepted === true\`, \`state.eventSeq === ev.seq\`.
- **I3 (Prerequisite Readiness Gate):** If entry \`state.depsReady === false\` and \`(ev.op === "start" || ev.op === "retry_rehydrate")\`, then \`res.accepted === false\`.
- **I4 (Worker Pool Conservation):** \`state.freeWorkers + state.busyWorkers + state.reservedStandby === state.totalWorkers\`, with \`state.freeWorkers >= 0\`, \`state.busyWorkers >= 0\`, \`state.reservedStandby >= 0\`.
- **I5 (Cache Quota & Retry Budget Floor):** \`0 <= state.cacheBytes <= state.maxCacheBytes\`, \`state.evictedChunks >= entryState.evictedChunks\`, and \`state.retryBudget >= 0\`.
- **I6 (Standby Reserve Floor on Normal Starts):** If \`ev.op === "start"\` and \`ev.allowStandbyBorrow === false\` and \`res.accepted === true\`, then \`state.reservedStandby === entryState.reservedStandby\`.`;

function makeDagPipelineSource(isBuggy) {
  const mirrorAbortCleanup = isBuggy
    ? `        rollbackWorkers(state, lease);
        return { accepted: false, code: "mirror_offline_chunk1", allocatedWorkers: 0 };`
    : `        rollbackCacheStage(state, staged0);
        rollbackWorkers(state, lease);
        return { accepted: false, code: "mirror_offline_chunk1", allocatedWorkers: 0 };`;

  return `function acquireWorkers(state, needed, allowBorrow) {
  if (state.freeWorkers >= needed) {
    state.freeWorkers -= needed;
    state.busyWorkers += needed;
    return { ok: true, fromFree: needed, fromStandby: 0 };
  }
  if (!allowBorrow) {
    return { ok: false, fromFree: 0, fromStandby: 0 };
  }
  const fromFree = state.freeWorkers;
  const rem = needed - fromFree;
  if (state.reservedStandby < rem) {
    return { ok: false, fromFree: 0, fromStandby: 0 };
  }
  state.freeWorkers = 0;
  state.reservedStandby -= rem;
  state.busyWorkers += needed;
  return { ok: true, fromFree, fromStandby: rem };
}

function rollbackWorkers(state, lease) {
  const total = lease.fromFree + lease.fromStandby;
  state.busyWorkers -= total;
  state.freeWorkers += lease.fromFree;
  state.reservedStandby += lease.fromStandby;
}

function stageCacheChunk(state, bytes, allowEvict) {
  if (bytes <= 0) {
    return { ok: true, addedBytes: 0, evictedBytes: 0, evictedCount: 0 };
  }
  if (bytes > state.maxCacheBytes) {
    return { ok: false, addedBytes: 0, evictedBytes: 0, evictedCount: 0 };
  }
  const freeSpace = state.maxCacheBytes - state.cacheBytes;
  if (freeSpace >= bytes) {
    state.cacheBytes += bytes;
    return { ok: true, addedBytes: bytes, evictedBytes: 0, evictedCount: 0 };
  }
  if (!allowEvict) {
    return { ok: false, addedBytes: 0, evictedBytes: 0, evictedCount: 0 };
  }
  const needEvict = bytes - freeSpace;
  if (state.cacheBytes < needEvict) {
    return { ok: false, addedBytes: 0, evictedBytes: 0, evictedCount: 0 };
  }
  const chunks = Math.max(1, Math.ceil(needEvict / 25));
  state.cacheBytes = state.cacheBytes - needEvict + bytes;
  state.evictedChunks += chunks;
  return { ok: true, addedBytes: bytes, evictedBytes: needEvict, evictedCount: chunks };
}

function rollbackCacheStage(state, staged) {
  state.cacheBytes = state.cacheBytes - staged.addedBytes + staged.evictedBytes;
  state.evictedChunks -= staged.evictedCount;
}

function scheduleStageAttempt(ev, state) {
  if (ev.seq <= state.eventSeq) {
    return { accepted: false, code: "stale_event", allocatedWorkers: 0 };
  }
  if (!state.depsReady && (ev.op === "start" || ev.op === "retry_rehydrate")) {
    return { accepted: false, code: "deps_unready", allocatedWorkers: 0 };
  }

  if (ev.op === "start") {
    const lease = acquireWorkers(state, ev.workers, ev.allowStandbyBorrow);
    if (!lease.ok) {
      return { accepted: false, code: "no_workers", allocatedWorkers: 0 };
    }
    const staged = stageCacheChunk(state, ev.chunk0Bytes, ev.allowCacheEvict);
    if (!staged.ok) {
      rollbackWorkers(state, lease);
      return { accepted: false, code: "cache_full", allocatedWorkers: 0 };
    }
    state.eventSeq = ev.seq;
    return { accepted: true, code: null, allocatedWorkers: ev.workers };
  }

  if (ev.op === "retry_rehydrate") {
    const retryCost = ev.chunk1Bytes > 0 ? 2 : 1;
    if (state.retryBudget < retryCost) {
      return { accepted: false, code: "retry_budget_exhausted", allocatedWorkers: 0 };
    }
    const lease = acquireWorkers(state, ev.workers, true);
    if (!lease.ok) {
      return { accepted: false, code: "retry_no_workers", allocatedWorkers: 0 };
    }
    const staged0 = stageCacheChunk(state, ev.chunk0Bytes, ev.allowCacheEvict);
    if (!staged0.ok) {
      rollbackWorkers(state, lease);
      return { accepted: false, code: "chunk0_cache_fail", allocatedWorkers: 0 };
    }
    if (ev.chunk1Bytes > 0) {
      if (!state.mirrorOnline && ev.strictMirror) {
${mirrorAbortCleanup}
      }
      const staged1 = stageCacheChunk(state, ev.chunk1Bytes, false);
      if (!staged1.ok) {
        rollbackCacheStage(state, staged0);
        rollbackWorkers(state, lease);
        return { accepted: false, code: "chunk1_no_evict_space", allocatedWorkers: 0 };
      }
    }
    state.retryBudget -= retryCost;
    state.eventSeq = ev.seq;
    return { accepted: true, code: null, allocatedWorkers: ev.workers };
  }

  if (ev.op === "finish") {
    if (state.busyWorkers < ev.workers) {
      return { accepted: false, code: "invalid_release_count", allocatedWorkers: 0 };
    }
    state.busyWorkers -= ev.workers;
    const restoreStandby = Math.min(ev.workers, Math.max(0, 2 - state.reservedStandby));
    state.reservedStandby += restoreStandby;
    state.freeWorkers += (ev.workers - restoreStandby);
    const reclaim = Math.min(state.cacheBytes, ev.chunk0Bytes);
    state.cacheBytes -= reclaim;
    state.eventSeq = ev.seq;
    return { accepted: true, code: null, allocatedWorkers: 0 };
  }

  return { accepted: false, code: "unknown_op", allocatedWorkers: 0 };
}`;
}

function verifyDagPipeline(code) {
  const ctx = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__fn = scheduleStageAttempt;`, ctx);
  const fn = ctx.__fn;
  const counts = { I1: 0, I2: 0, I3: 0, I4: 0, I5: 0, I6: 0 };
  let total = 0, accepted = 0;
  for (const op of ['start', 'retry_rehydrate', 'finish']) {
    for (const [freeW, busyW, standW] of [[3, 2, 1], [1, 3, 2]]) {
      for (const cacheBytes of [20, 80]) {
        for (const depsReady of [false, true]) {
          for (const mirrorOnline of [false, true]) {
            for (const seq of [7, 8]) {
              for (const workers of [2, 4]) {
                for (const chunk1Bytes of [0, 30]) {
                  for (const allowStandbyBorrow of [false, true]) {
                    for (const allowCacheEvict of [false, true]) {
                      for (const strictMirror of [false, true]) {
                        const entry = {
                          freeWorkers: freeW,
                          busyWorkers: busyW,
                          reservedStandby: standW,
                          totalWorkers: freeW + busyW + standW,
                          cacheBytes,
                          maxCacheBytes: 100,
                          evictedChunks: 2,
                          retryBudget: 3,
                          depsReady,
                          mirrorOnline,
                          eventSeq: 7,
                        };
                        const state = { ...entry };
                        const ev = {
                          seq, op, workers, chunk0Bytes: 30, chunk1Bytes,
                          allowStandbyBorrow, allowCacheEvict, strictMirror,
                        };
                        const res = fn(ev, state);
                        total++;
                        if (res.accepted) accepted++;
                        if (!res.accepted) {
                          const same = res.allocatedWorkers === 0 && Object.keys(entry).every(k => state[k] === entry[k]);
                          if (!same) counts.I1++;
                        }
                        if ((ev.seq <= entry.eventSeq && res.accepted) || (res.accepted && state.eventSeq !== ev.seq)) counts.I2++;
                        if (!entry.depsReady && (ev.op === 'start' || ev.op === 'retry_rehydrate') && res.accepted) counts.I3++;
                        if (state.freeWorkers + state.busyWorkers + state.reservedStandby !== state.totalWorkers ||
                            state.freeWorkers < 0 || state.busyWorkers < 0 || state.reservedStandby < 0) counts.I4++;
                        if (state.cacheBytes < 0 || state.cacheBytes > state.maxCacheBytes ||
                            state.evictedChunks < entry.evictedChunks || state.retryBudget < 0) counts.I5++;
                        if (ev.op === 'start' && !ev.allowStandbyBorrow && res.accepted && state.reservedStandby !== entry.reservedStandby) counts.I6++;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { total, accepted, counts };
}

// ---------------------------------------------------------------------------
// Family 4: Hierarchical Tenant Burst/Sustained Token Broker (target bug: I5)
// ---------------------------------------------------------------------------
const RATE_BROKER_SPEC = `### Input Preconditions (guaranteed for all legal calls \`acquireTenantQuota(req, broker)\`)
- \`0 <= broker.tenantTokens <= broker.tenantCap\` (\`broker.tenantCap\` in \`20..100\`).
- \`0 <= broker.burstReserve <= broker.burstCap\` (\`broker.burstCap\` in \`10..60\`).
- \`0 <= broker.sharedPool <= broker.sharedCap\` (\`broker.sharedCap\` in \`20..120\`).
- \`0 <= broker.borrowedDebt <= broker.maxDebt\` (\`broker.maxDebt\` in \`10..50\`), \`0 <= broker.slaFloor <= broker.sharedCap\`.
- \`broker.outstandingIssued >= 0\` (\`0..120\`), \`broker.nowStep >= 0\`, \`broker.suspended\` is boolean.
- \`req.step >= 0\`; \`req.mode\` is \`"acquire"\`, \`"refund_unused"\`, or \`"rebalance"\`; \`req.amount\` in \`1..80\`; \`req.priority\` is \`"high"\` or \`"best_effort"\`; \`req.allowDebt\` is boolean.

### Required Postcondition Invariants (must hold after EVERY legal call \`res = acquireTenantQuota(req, broker)\`)
- **I1 (Rejected-Request Atomicity):** Whenever \`res.ok === false\`, \`res.granted === 0\` AND every field of \`broker\` (\`tenantTokens\`, \`tenantCap\`, \`burstReserve\`, \`burstCap\`, \`sharedPool\`, \`sharedCap\`, \`borrowedDebt\`, \`maxDebt\`, \`slaFloor\`, \`outstandingIssued\`, \`nowStep\`, \`suspended\`) equals its exact entry value.
- **I2 (Monotonic Clock Step):** If entry \`req.step < entryBroker.nowStep\`, then \`res.ok === false\`; after every call, \`broker.nowStep >= entryBroker.nowStep\`.
- **I3 (Suspended-Tenant Acquire Block):** If entry \`broker.suspended === true\` and \`req.mode === "acquire"\`, then \`res.ok === false\`.
- **I4 (Issued-Token Tracking Identity):** Across every call, \`broker.outstandingIssued === entryBroker.outstandingIssued + (res.ok ? res.netIssuedDelta : 0)\`, and \`broker.outstandingIssued >= 0\`.
- **I5 (Bucket Capacities & Debt Bounds):** \`0 <= broker.tenantTokens <= broker.tenantCap\`, \`0 <= broker.burstReserve <= broker.burstCap\`, \`0 <= broker.sharedPool <= broker.sharedCap\`, and \`0 <= broker.borrowedDebt <= broker.maxDebt\`.
- **I6 (Best-Effort Shared SLA Reserve):** If \`req.mode === "acquire"\` and \`req.priority === "best_effort"\` and \`res.ok === true\`, then \`broker.sharedPool >= Math.min(entryBroker.sharedPool, broker.slaFloor)\`.`;

function makeRateBrokerSource(isBuggy) {
  const refundCreditBlock = isBuggy
    ? `    const restoreBurst = Math.min(ws.burstCap - ws.burstReserve, rem);
    ws.burstReserve += restoreBurst;
    rem -= restoreBurst;

    ws.tenantTokens += rem;`
    : `    const restoreBurst = Math.min(ws.burstCap - ws.burstReserve, rem);
    ws.burstReserve += restoreBurst;
    rem -= restoreBurst;

    const restoreTenant = Math.min(ws.tenantCap - ws.tenantTokens, rem);
    ws.tenantTokens += restoreTenant;
    rem -= restoreTenant;
    if (rem > 0) {
      ws.sharedPool = Math.min(ws.sharedCap, ws.sharedPool + rem);
    }`;

  return `function applyTimeRefill(ws, elapsedSteps) {
  if (elapsedSteps <= 0) return;
  let generated = elapsedSteps * 4;
  if (ws.borrowedDebt > 0) {
    const repay = Math.min(ws.borrowedDebt, generated);
    ws.borrowedDebt -= repay;
    ws.sharedPool = Math.min(ws.sharedCap, ws.sharedPool + repay);
    generated -= repay;
  }
  if (generated > 0) {
    const toTenant = Math.min(ws.tenantCap - ws.tenantTokens, generated);
    ws.tenantTokens += toTenant;
    generated -= toTenant;
  }
  if (generated > 0 && !ws.suspended) {
    const toBurst = Math.min(ws.burstCap - ws.burstReserve, Math.floor(generated / 2));
    ws.burstReserve += toBurst;
  }
}

function borrowFromShared(ws, needed, priority, allowDebt) {
  if (needed <= 0) return true;
  if (!allowDebt) return false;
  const debtRoom = ws.maxDebt - ws.borrowedDebt;
  if (debtRoom < needed) return false;
  const floor = priority === "best_effort" ? Math.min(ws.sharedPool, ws.slaFloor) : 0;
  const availShared = Math.max(0, ws.sharedPool - floor);
  if (availShared < needed) return false;
  ws.sharedPool -= needed;
  ws.borrowedDebt += needed;
  return true;
}

function acquireTenantQuota(req, broker) {
  if (req.step < broker.nowStep) {
    return { ok: false, code: "clock_skew", granted: 0, netIssuedDelta: 0 };
  }
  if (broker.suspended && req.mode === "acquire") {
    return { ok: false, code: "tenant_suspended", granted: 0, netIssuedDelta: 0 };
  }

  const ws = {
    tenantTokens: broker.tenantTokens,
    tenantCap: broker.tenantCap,
    burstReserve: broker.burstReserve,
    burstCap: broker.burstCap,
    sharedPool: broker.sharedPool,
    sharedCap: broker.sharedCap,
    borrowedDebt: broker.borrowedDebt,
    maxDebt: broker.maxDebt,
    slaFloor: broker.slaFloor,
    outstandingIssued: broker.outstandingIssued,
    nowStep: req.step,
    suspended: broker.suspended,
  };

  applyTimeRefill(ws, req.step - broker.nowStep);
  let granted = 0;
  let netIssuedDelta = 0;

  if (req.mode === "acquire") {
    let need = req.amount;
    const fromTenant = Math.min(ws.tenantTokens, need);
    ws.tenantTokens -= fromTenant;
    need -= fromTenant;

    if (need > 0) {
      const fromBurst = Math.min(ws.burstReserve, need);
      ws.burstReserve -= fromBurst;
      need -= fromBurst;
    }

    if (need > 0) {
      if (!borrowFromShared(ws, need, req.priority, req.allowDebt)) {
        return { ok: false, code: "quota_exceeded", granted: 0, netIssuedDelta: 0 };
      }
    }
    granted = req.amount;
    netIssuedDelta = req.amount;
    ws.outstandingIssued += req.amount;
  } else if (req.mode === "refund_unused") {
    if (req.amount > ws.outstandingIssued) {
      return { ok: false, code: "refund_exceeds_issued", granted: 0, netIssuedDelta: 0 };
    }
    ws.outstandingIssued -= req.amount;
    netIssuedDelta = -req.amount;

    let rem = req.amount;
    if (ws.borrowedDebt > 0) {
      const payDebt = Math.min(ws.borrowedDebt, rem);
      ws.borrowedDebt -= payDebt;
      ws.sharedPool = Math.min(ws.sharedCap, ws.sharedPool + payDebt);
      rem -= payDebt;
    }

${refundCreditBlock}
  } else if (req.mode === "rebalance") {
    if (ws.borrowedDebt > 0 && ws.tenantTokens > 0) {
      const settle = Math.min(ws.borrowedDebt, ws.tenantTokens);
      ws.tenantTokens -= settle;
      ws.borrowedDebt -= settle;
      ws.sharedPool = Math.min(ws.sharedCap, ws.sharedPool + settle);
    }
    if (!ws.suspended && ws.borrowedDebt === 0 && ws.tenantTokens > Math.floor(ws.tenantCap / 2)) {
      const shift = Math.min(ws.burstCap - ws.burstReserve, ws.tenantTokens - Math.floor(ws.tenantCap / 2));
      ws.tenantTokens -= shift;
      ws.burstReserve += shift;
    }
  } else {
    return { ok: false, code: "unknown_mode", granted: 0, netIssuedDelta: 0 };
  }

  broker.tenantTokens = ws.tenantTokens;
  broker.burstReserve = ws.burstReserve;
  broker.sharedPool = ws.sharedPool;
  broker.borrowedDebt = ws.borrowedDebt;
  broker.outstandingIssued = ws.outstandingIssued;
  broker.nowStep = ws.nowStep;
  return { ok: true, code: null, granted, netIssuedDelta };
}`;
}

function verifyRateBroker(code) {
  const ctx = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__fn = acquireTenantQuota;`, ctx);
  const fn = ctx.__fn;
  const counts = { I1: 0, I2: 0, I3: 0, I4: 0, I5: 0, I6: 0 };
  let total = 0, accepted = 0;
  for (const mode of ['acquire', 'refund_unused', 'rebalance']) {
    for (const tenantTokens of [10, 28]) {
      for (const burstReserve of [6, 15]) {
        for (const borrowedDebt of [0, 8]) {
          for (const suspended of [false, true]) {
            for (const step of [9, 10, 14]) {
              for (const amount of [12, 35]) {
                for (const priority of ['high', 'best_effort']) {
                  for (const allowDebt of [false, true]) {
                    const entry = {
                      tenantTokens,
                      tenantCap: 30,
                      burstReserve,
                      burstCap: 15,
                      sharedPool: 25,
                      sharedCap: 40,
                      borrowedDebt,
                      maxDebt: 20,
                      slaFloor: 15,
                      outstandingIssued: 25,
                      nowStep: 10,
                      suspended,
                    };
                    const broker = { ...entry };
                    const req = { step, mode, amount, priority, allowDebt };
                    const res = fn(req, broker);
                    total++;
                    if (res.ok) accepted++;
                    if (!res.ok) {
                      const same = res.granted === 0 && Object.keys(entry).every(k => broker[k] === entry[k]);
                      if (!same) counts.I1++;
                    }
                    if ((req.step < entry.nowStep && res.ok) || broker.nowStep < entry.nowStep) counts.I2++;
                    if (entry.suspended && req.mode === 'acquire' && res.ok) counts.I3++;
                    if (broker.outstandingIssued !== entry.outstandingIssued + (res.ok ? res.netIssuedDelta : 0) ||
                        broker.outstandingIssued < 0) counts.I4++;
                    if (broker.tenantTokens < 0 || broker.tenantTokens > broker.tenantCap ||
                        broker.burstReserve < 0 || broker.burstReserve > broker.burstCap ||
                        broker.sharedPool < 0 || broker.sharedPool > broker.sharedCap ||
                        broker.borrowedDebt < 0 || broker.borrowedDebt > broker.maxDebt) counts.I5++;
                    if (req.mode === 'acquire' && req.priority === 'best_effort' && res.ok &&
                        broker.sharedPool < Math.min(entry.sharedPool, broker.slaFloor)) counts.I6++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { total, accepted, counts };
}

// ---------------------------------------------------------------------------
// Family 5: MVCC Snapshot Pinning & WAL Segment Compactor (target bug: I2)
// ---------------------------------------------------------------------------
const SNAPSHOT_GC_SPEC = `### Input Preconditions (guaranteed for all legal calls \`runWalCompaction(plan, store)\`)
- \`store.oldestRetainedLsn >= 0\`, \`store.lastCheckpointLsn >= store.oldestRetainedLsn\`, \`store.headLsn >= store.lastCheckpointLsn\` (integers).
- \`store.activePins >= 0\`; whenever entry \`store.activePins > 0\`, entry \`store.oldestRetainedLsn <= store.minPinnedLsn <= store.headLsn\`.
- \`store.segmentSpan\` is \`16\`; \`store.bytesPerLsn\` is \`4\`; \`store.hotWalBytes === (store.headLsn - store.oldestRetainedLsn) * store.bytesPerLsn + store.baseHeaderBytes\` (\`store.baseHeaderBytes === 16\`).
- \`store.coldArchiveBytes >= 0\`, \`store.reclaimedBytes >= 0\`, \`store.replicaReadOnly\` is boolean, \`store.planSeq\` in \`0..30\`.
- \`plan.seq\` in \`0..35\`; \`plan.mode\` is \`"standard"\`, \`"pressure_relief"\`, or \`"archive_roll"\`; \`plan.requestedSegments\` in \`1..6\`; \`plan.flushHintLsn\` in \`0..64\`; \`plan.releasePins\` in \`0..3\`; \`plan.nextMinPinnedLsn\` in \`0..64\`; \`plan.allowHalfSplit\` and \`plan.archiveBeforeDrop\` are booleans.

### Required Postcondition Invariants (must hold after EVERY legal call \`res = runWalCompaction(plan, store)\`)
- **I1 (Rejected-Plan Atomicity):** Whenever \`res.ok === false\`, \`res.advancedLsn === 0\` AND every field of \`store\` (\`oldestRetainedLsn\`, \`lastCheckpointLsn\`, \`headLsn\`, \`activePins\`, \`minPinnedLsn\`, \`segmentSpan\`, \`bytesPerLsn\`, \`baseHeaderBytes\`, \`hotWalBytes\`, \`coldArchiveBytes\`, \`reclaimedBytes\`, \`replicaReadOnly\`, \`planSeq\`) equals its exact entry value.
- **I2 (Pinned-Snapshot Horizon Safety):** Whenever \`store.activePins > 0\` after the call, \`store.oldestRetainedLsn <= store.minPinnedLsn\`.
- **I3 (Read-Only Replica Pressure Fence):** If entry \`store.replicaReadOnly === true\` and \`plan.mode === "pressure_relief"\` and \`plan.archiveBeforeDrop === false\`, then \`res.ok === false\`.
- **I4 (WAL + Archive + Reclaimed Byte Conservation):** Across every call,
  \`(store.hotWalBytes + store.coldArchiveBytes + store.reclaimedBytes) === (entryStore.hotWalBytes + entryStore.coldArchiveBytes + entryStore.reclaimedBytes)\`, and \`store.hotWalBytes === (store.headLsn - store.oldestRetainedLsn) * store.bytesPerLsn + store.baseHeaderBytes\`.
- **I5 (Monotonic LSN Progress & Non-Negative Counters):** \`store.oldestRetainedLsn >= entryStore.oldestRetainedLsn\`, \`store.hotWalBytes >= store.baseHeaderBytes\`, \`store.coldArchiveBytes >= 0\`, \`store.reclaimedBytes >= 0\`, and \`res.advancedLsn === store.oldestRetainedLsn - entryStore.oldestRetainedLsn\`.
- **I6 (Flushed-Checkpoint Horizon):** After every call, \`store.oldestRetainedLsn <= store.lastCheckpointLsn\`.`;

function makeSnapshotGcSource(isBuggy) {
  const halfSplitCondition = isBuggy
    ? `      if (fullSegs === 0 && plan.allowHalfSplit && ws.oldestLsn + halfSpan <= ws.lastCheckpointLsn)`
    : `      if (fullSegs === 0 && plan.allowHalfSplit && ws.oldestLsn + halfSpan <= safeHorizon)`;

  return `function computeSafeLsnHorizon(ws) {
  let horizon = ws.lastCheckpointLsn;
  if (ws.activePins > 0 && ws.minPinnedLsn < horizon) {
    horizon = ws.minPinnedLsn;
  }
  return horizon;
}

function tryAdvanceCheckpoint(ws, flushHintLsn, replicaReadOnly) {
  if (flushHintLsn <= ws.lastCheckpointLsn) {
    return 0;
  }
  const maxFlush = replicaReadOnly
    ? Math.min(ws.headLsn, ws.lastCheckpointLsn + ws.segmentSpan)
    : ws.headLsn;
  const target = Math.min(maxFlush, flushHintLsn);
  if (target > ws.lastCheckpointLsn) {
    const delta = target - ws.lastCheckpointLsn;
    ws.lastCheckpointLsn = target;
    return delta;
  }
  return 0;
}

function releaseExpiredPins(ws, unpinCount, nextMinPinnedLsn) {
  if (unpinCount <= 0 || ws.activePins === 0) {
    return;
  }
  const dropped = Math.min(ws.activePins, unpinCount);
  ws.activePins -= dropped;
  if (ws.activePins > 0 && nextMinPinnedLsn > ws.minPinnedLsn) {
    ws.minPinnedLsn = Math.min(ws.headLsn, nextMinPinnedLsn);
  }
}

function accountFreedBytes(ws, deltaLsn, toArchive) {
  const bytes = deltaLsn * ws.bytesPerLsn;
  ws.oldestLsn += deltaLsn;
  ws.hotWalBytes -= bytes;
  if (toArchive) {
    ws.coldArchiveBytes += bytes;
  } else {
    ws.reclaimedBytes += bytes;
  }
}

function runCompactionRounds(ws, rounds, perRoundSegs, safeHorizon, toArchive) {
  let totalAdvanced = 0;
  for (let r = 0; r < rounds; r++) {
    const availSegs = Math.floor((safeHorizon - ws.oldestLsn) / ws.segmentSpan);
    if (availSegs <= 0) {
      break;
    }
    const stepSegs = Math.min(perRoundSegs, availSegs);
    const stepLsn = stepSegs * ws.segmentSpan;
    accountFreedBytes(ws, stepLsn, toArchive);
    totalAdvanced += stepLsn;
  }
  return totalAdvanced;
}

function runWalCompaction(plan, store) {
  if (plan.seq <= store.planSeq) {
    return { ok: false, code: "stale_plan", advancedLsn: 0 };
  }
  if (store.replicaReadOnly && plan.mode === "pressure_relief" && !plan.archiveBeforeDrop) {
    return { ok: false, code: "replica_requires_archive", advancedLsn: 0 };
  }

  const ws = {
    oldestLsn: store.oldestRetainedLsn,
    lastCheckpointLsn: store.lastCheckpointLsn,
    headLsn: store.headLsn,
    activePins: store.activePins,
    minPinnedLsn: store.minPinnedLsn,
    segmentSpan: store.segmentSpan,
    bytesPerLsn: store.bytesPerLsn,
    baseHeaderBytes: store.baseHeaderBytes,
    hotWalBytes: store.hotWalBytes,
    coldArchiveBytes: store.coldArchiveBytes,
    reclaimedBytes: store.reclaimedBytes,
  };

  if (plan.flushHintLsn && plan.flushHintLsn > ws.lastCheckpointLsn) {
    tryAdvanceCheckpoint(ws, plan.flushHintLsn, store.replicaReadOnly);
  }
  if (plan.releasePins && plan.releasePins > 0) {
    releaseExpiredPins(ws, plan.releasePins, plan.nextMinPinnedLsn || ws.minPinnedLsn);
  }

  const safeHorizon = computeSafeLsnHorizon(ws);
  if (safeHorizon < ws.oldestLsn) {
    return { ok: false, code: "corrupt_horizon", advancedLsn: 0 };
  }

  let advance = 0;

  if (plan.mode === "standard") {
    advance = runCompactionRounds(ws, 2, Math.ceil(plan.requestedSegments / 2), safeHorizon, plan.archiveBeforeDrop);
    if (advance <= 0) {
      return { ok: false, code: "no_full_segment_eligible", advancedLsn: 0 };
    }
  } else if (plan.mode === "pressure_relief") {
    const maxAvailLsn = safeHorizon - ws.oldestLsn;
    const fullSegs = Math.min(plan.requestedSegments, Math.floor(maxAvailLsn / ws.segmentSpan));
    if (fullSegs > 0) {
      advance = fullSegs * ws.segmentSpan;
    } else {
      const halfSpan = Math.floor(ws.segmentSpan / 2);
${halfSplitCondition} {
        advance = halfSpan;
      }
    }
    if (advance <= 0) {
      return { ok: false, code: "pressure_pinned_blocked", advancedLsn: 0 };
    }
    accountFreedBytes(ws, advance, plan.archiveBeforeDrop);
  } else if (plan.mode === "archive_roll") {
    const targetLsn = Math.min(safeHorizon, ws.oldestLsn + plan.requestedSegments * ws.segmentSpan);
    advance = targetLsn - ws.oldestLsn;
    if (advance <= 0) {
      return { ok: false, code: "nothing_to_archive", advancedLsn: 0 };
    }
    accountFreedBytes(ws, advance, true);
  } else {
    return { ok: false, code: "unknown_mode", advancedLsn: 0 };
  }

  store.oldestRetainedLsn = ws.oldestLsn;
  store.lastCheckpointLsn = ws.lastCheckpointLsn;
  store.activePins = ws.activePins;
  store.minPinnedLsn = ws.minPinnedLsn;
  store.hotWalBytes = ws.hotWalBytes;
  store.coldArchiveBytes = ws.coldArchiveBytes;
  store.reclaimedBytes = ws.reclaimedBytes;
  store.planSeq = plan.seq;
  return { ok: true, code: null, advancedLsn: advance };
}`;
}

function verifySnapshotGc(code) {
  const ctx = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__fn = runWalCompaction;`, ctx);
  const fn = ctx.__fn;
  const counts = { I1: 0, I2: 0, I3: 0, I4: 0, I5: 0, I6: 0 };
  let total = 0, accepted = 0;
  for (const mode of ['standard', 'pressure_relief', 'archive_roll']) {
    for (const activePins of [0, 2]) {
      for (const minPinnedLsn of [20, 28, 40]) {
        for (const lastCheckpointLsn of [24, 36]) {
          for (const replicaReadOnly of [false, true]) {
            for (const seq of [3, 4]) {
              for (const requestedSegments of [1, 2]) {
                for (const allowHalfSplit of [false, true]) {
                  for (const archiveBeforeDrop of [false, true]) {
                    const oldest = 16;
                    const head = 64;
                    const entry = {
                      oldestRetainedLsn: oldest,
                      lastCheckpointLsn,
                      headLsn: head,
                      activePins,
                      minPinnedLsn,
                      segmentSpan: 16,
                      bytesPerLsn: 4,
                      baseHeaderBytes: 16,
                      hotWalBytes: (head - oldest) * 4 + 16,
                      coldArchiveBytes: 32,
                      reclaimedBytes: 16,
                      replicaReadOnly,
                      planSeq: 3,
                    };
                    const store = { ...entry };
                    const plan = {
                      seq, mode, requestedSegments, allowHalfSplit, archiveBeforeDrop,
                      flushHintLsn: 0, releasePins: 0, nextMinPinnedLsn: 0,
                    };
                    const res = fn(plan, store);
                    total++;
                    if (res.ok) accepted++;
                    if (!res.ok) {
                      const same = res.advancedLsn === 0 && Object.keys(entry).every(k => store[k] === entry[k]);
                      if (!same) counts.I1++;
                    }
                    if (store.activePins > 0 && store.oldestRetainedLsn > store.minPinnedLsn) counts.I2++;
                    if (entry.replicaReadOnly && plan.mode === 'pressure_relief' && !plan.archiveBeforeDrop && res.ok) counts.I3++;
                    const totalAfter = store.hotWalBytes + store.coldArchiveBytes + store.reclaimedBytes;
                    const totalBefore = entry.hotWalBytes + entry.coldArchiveBytes + entry.reclaimedBytes;
                    const expectedHot = (store.headLsn - store.oldestRetainedLsn) * store.bytesPerLsn + store.baseHeaderBytes;
                    if (totalAfter !== totalBefore || store.hotWalBytes !== expectedHot) counts.I4++;
                    if (store.oldestRetainedLsn < entry.oldestRetainedLsn || store.hotWalBytes < store.baseHeaderBytes ||
                        store.coldArchiveBytes < 0 || store.reclaimedBytes < 0 ||
                        res.advancedLsn !== store.oldestRetainedLsn - entry.oldestRetainedLsn) counts.I5++;
                    if (store.oldestRetainedLsn > store.lastCheckpointLsn) counts.I6++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { total, accepted, counts };
}

// ---------------------------------------------------------------------------
// Family 6: Weighted Canary & Circuit-Breaker Failover Router (target bug: I6)
// ---------------------------------------------------------------------------
const CIRCUIT_ROUTER_SPEC = `### Input Preconditions (guaranteed for all legal calls \`routeTrafficWindow(win, router)\`)
- \`0 <= router.primaryInflight <= router.primaryCap\` (\`router.primaryCap\` in \`30..100\`).
- \`0 <= router.canaryInflight <= router.canaryCap\` (\`router.canaryCap\` in \`10..40\`).
- \`0 <= router.fallbackInflight <= router.fallbackCap\` (\`router.fallbackCap\` in \`20..80\`).
- \`router.breakerOpen\` and \`router.canaryVerified\` are booleans; \`router.windowEpoch\` in \`0..30\`.
- Whenever entry \`router.canaryVerified === false\` and entry \`router.canaryInflight > 0\`, entry \`3 * router.canaryInflight <= router.primaryInflight\`.
- \`win.epoch\` in \`0..35\`; \`win.drainedPrimary\` in \`0..50\`; \`win.drainedCanary\` in \`0..20\`; \`win.drainedFallback\` in \`0..30\`; \`win.incoming\` in \`0..60\`; \`win.canaryWeightPct\` in \`0..50\`; \`win.probeCanary\`, \`win.promoteCanary\`, and \`win.tripBreaker\` are booleans.

### Required Postcondition Invariants (must hold after EVERY legal call \`res = routeTrafficWindow(win, router)\`)
- **I1 (Rejected-Window Atomicity):** Whenever \`res.ok === false\`, \`res.primarySent === 0\`, \`res.canarySent === 0\`, \`res.fallbackSent === 0\`, \`res.shed === 0\`, AND every field of \`router\` (\`primaryInflight\`, \`primaryCap\`, \`canaryInflight\`, \`canaryCap\`, \`fallbackInflight\`, \`fallbackCap\`, \`breakerOpen\`, \`canaryVerified\`, \`windowEpoch\`) equals its exact entry value.
- **I2 (Window Epoch Monotonicity):** If entry \`win.epoch <= entryRouter.windowEpoch\`, then \`res.ok === false\`; whenever \`res.ok === true\`, \`router.windowEpoch === win.epoch\`.
- **I3 (Open-Breaker Canary Quarantine):** If \`(entryRouter.breakerOpen === true || win.tripBreaker === true)\` and \`win.probeCanary === false\`, then \`res.canarySent === 0\`.
- **I4 (Incoming Traffic Conservation):** Whenever \`res.ok === true\`, \`res.primarySent + res.canarySent + res.fallbackSent + res.shed === win.incoming\` (all four non-negative integers).
- **I5 (Pool Capacity Bounds):** \`0 <= router.primaryInflight <= router.primaryCap\`, \`0 <= router.canaryInflight <= router.canaryCap\`, and \`0 <= router.fallbackInflight <= router.fallbackCap\`.
- **I6 (Unverified Canary 25% Blast-Radius Cap):** Whenever \`router.canaryVerified === false\` and \`router.canaryInflight > 0\` after the call, \`3 * router.canaryInflight <= router.primaryInflight\` (i.e. unverified canary inflight never exceeds 25% of combined primary + canary inflight).`;

function makeCircuitRouterSource(isBuggy) {
  const rebalanceAfterDispatch = isBuggy
    ? `  // New canary dispatches were capped against maxCanaryAllowed above.`
    : `  if (!ws.canaryVerified && ws.canaryInflight > 0 && 3 * ws.canaryInflight > ws.primaryInflight) {
    const neededShift = Math.ceil((3 * ws.canaryInflight - ws.primaryInflight) / 4);
    const shiftToPrimary = Math.min(ws.canaryInflight, neededShift, ws.primaryCap - ws.primaryInflight);
    ws.canaryInflight -= shiftToPrimary;
    ws.primaryInflight += shiftToPrimary;
    if (3 * ws.canaryInflight > ws.primaryInflight) {
      const maxAllowedStill = Math.floor(ws.primaryInflight / 3);
      const excessCanary = ws.canaryInflight - maxAllowedStill;
      const shiftToFallback = Math.min(excessCanary, ws.fallbackCap - ws.fallbackInflight);
      if (shiftToFallback < excessCanary) {
        return { ok: false, code: "canary_ratio_unrebalanceable", primarySent: 0, canarySent: 0, fallbackSent: 0, shed: 0 };
      }
      ws.canaryInflight -= shiftToFallback;
      ws.fallbackInflight += shiftToFallback;
    }
  }`;

  return `function applyDrains(ws, win) {
  if (win.drainedPrimary > 0) {
    const dPrim = Math.min(ws.primaryInflight, win.drainedPrimary);
    ws.primaryInflight -= dPrim;
  }
  if (win.drainedCanary > 0) {
    const dCan = Math.min(ws.canaryInflight, win.drainedCanary);
    ws.canaryInflight -= dCan;
  }
  if (win.drainedFallback > 0) {
    const dFb = Math.min(ws.fallbackInflight, win.drainedFallback);
    ws.fallbackInflight -= dFb;
  }
}

function updateBreakerAndVerification(ws, win) {
  if (win.tripBreaker) {
    ws.breakerOpen = true;
    ws.canaryVerified = false;
  } else if (win.promoteCanary && !ws.breakerOpen) {
    ws.canaryVerified = true;
  } else if (win.probeCanary && ws.breakerOpen && ws.canaryInflight === 0) {
    // Half-open probe keeps breaker flagged open while permitting bounded probe traffic.
    ws.canaryVerified = false;
  }
}

function computeDesiredSplit(incoming, canaryWeightPct, allowNewCanary) {
  if (incoming <= 0) {
    return { wantPrimary: 0, wantCanary: 0 };
  }
  if (!allowNewCanary || canaryWeightPct <= 0) {
    return { wantPrimary: incoming, wantCanary: 0 };
  }
  const wantCanary = Math.floor((incoming * canaryWeightPct) / 100);
  return { wantPrimary: incoming - wantCanary, wantCanary };
}

function allocateBurstWaves(rem, ws, primaryAlready, fallbackAlready) {
  let addPrimary = 0;
  let addFallback = 0;
  for (let wave = 0; wave < 2 && rem > 0; wave++) {
    const pRoom = ws.primaryCap - ws.primaryInflight - primaryAlready - addPrimary;
    if (pRoom > 0) {
      const takeP = Math.min(rem, Math.ceil(pRoom / (2 - wave)));
      addPrimary += takeP;
      rem -= takeP;
    }
    if (rem > 0) {
      const fRoom = ws.fallbackCap - ws.fallbackInflight - fallbackAlready - addFallback;
      if (fRoom > 0) {
        const takeF = Math.min(rem, Math.ceil(fRoom / (2 - wave)));
        addFallback += takeF;
        rem -= takeF;
      }
    }
  }
  return { addPrimary, addFallback, remaining: rem };
}

function routeTrafficWindow(win, router) {
  if (win.epoch <= router.windowEpoch) {
    return { ok: false, code: "stale_epoch", primarySent: 0, canarySent: 0, fallbackSent: 0, shed: 0 };
  }
  if (win.incoming < 0 || win.canaryWeightPct < 0 || win.canaryWeightPct > 50) {
    return { ok: false, code: "bad_window_params", primarySent: 0, canarySent: 0, fallbackSent: 0, shed: 0 };
  }

  const ws = {
    primaryInflight: router.primaryInflight,
    primaryCap: router.primaryCap,
    canaryInflight: router.canaryInflight,
    canaryCap: router.canaryCap,
    fallbackInflight: router.fallbackInflight,
    fallbackCap: router.fallbackCap,
    breakerOpen: router.breakerOpen,
    canaryVerified: router.canaryVerified,
  };

  applyDrains(ws, win);
  updateBreakerAndVerification(ws, win);

  const allowNewCanary = !ws.breakerOpen || win.probeCanary;
  const split = computeDesiredSplit(win.incoming, win.canaryWeightPct, allowNewCanary);
  let rem = win.incoming;

  const primaryRoom = ws.primaryCap - ws.primaryInflight;
  let primarySent = Math.min(primaryRoom, split.wantPrimary);
  rem -= primarySent;

  let canarySent = 0;
  if (allowNewCanary && rem > 0 && split.wantCanary > 0) {
    const canaryRoom = ws.canaryCap - ws.canaryInflight;
    let maxCanaryTotal = ws.canaryCap;
    if (!ws.canaryVerified) {
      maxCanaryTotal = Math.min(ws.canaryCap, Math.floor((ws.primaryInflight + primarySent) / 3));
    }
    const ratioAllowance = Math.max(0, maxCanaryTotal - ws.canaryInflight);
    canarySent = Math.min(rem, canaryRoom, split.wantCanary, ratioAllowance);
    rem -= canarySent;
  }

  let fallbackSent = 0;
  if (rem > 0) {
    const waves = allocateBurstWaves(rem, ws, primarySent, 0);
    primarySent += waves.addPrimary;
    fallbackSent += waves.addFallback;
    rem = waves.remaining;
  }

  const shed = rem;
  ws.primaryInflight += primarySent;
  ws.canaryInflight += canarySent;
  ws.fallbackInflight += fallbackSent;

${rebalanceAfterDispatch}

  router.primaryInflight = ws.primaryInflight;
  router.canaryInflight = ws.canaryInflight;
  router.fallbackInflight = ws.fallbackInflight;
  router.breakerOpen = ws.breakerOpen;
  router.canaryVerified = ws.canaryVerified;
  router.windowEpoch = win.epoch;
  return { ok: true, code: null, primarySent, canarySent, fallbackSent, shed };
}`;
}

function verifyCircuitRouter(code) {
  const ctx = vm.createContext({});
  vm.runInContext(`${code}\n;globalThis.__fn = routeTrafficWindow;`, ctx);
  const fn = ctx.__fn;
  const counts = { I1: 0, I2: 0, I3: 0, I4: 0, I5: 0, I6: 0 };
  let total = 0, accepted = 0;
  for (const [primIn, canIn] of [[0, 0], [30, 10], [24, 6]]) {
    for (const breakerOpen of [false, true]) {
      for (const canaryVerified of [false, true]) {
        for (const epoch of [2, 3]) {
          for (const drainedPrimary of [0, 18]) {
            for (const drainedCanary of [0, 6]) {
              for (const incoming of [0, 20, 50]) {
                for (const probeCanary of [false, true]) {
                  for (const promoteCanary of [false, true]) {
                    for (const tripBreaker of [false, true]) {
                      const entry = {
                        primaryInflight: primIn,
                        primaryCap: 45,
                        canaryInflight: canIn,
                        canaryCap: 15,
                        fallbackInflight: 5,
                        fallbackCap: 30,
                        breakerOpen,
                        canaryVerified,
                        windowEpoch: 2,
                      };
                      const router = { ...entry };
                      const win = {
                        epoch, drainedPrimary, drainedCanary, drainedFallback: 2,
                        incoming, canaryWeightPct: 25, probeCanary, promoteCanary, tripBreaker,
                      };
                      const res = fn(win, router);
                      total++;
                      if (res.ok) accepted++;
                      if (!res.ok) {
                        const same = res.primarySent === 0 && res.canarySent === 0 &&
                          res.fallbackSent === 0 && res.shed === 0 &&
                          Object.keys(entry).every(k => router[k] === entry[k]);
                        if (!same) counts.I1++;
                      }
                      if ((win.epoch <= entry.windowEpoch && res.ok) || (res.ok && router.windowEpoch !== win.epoch)) counts.I2++;
                      if ((entry.breakerOpen || win.tripBreaker) && !win.probeCanary && res.canarySent !== 0) counts.I3++;
                      if (res.ok && (res.primarySent < 0 || res.canarySent < 0 || res.fallbackSent < 0 || res.shed < 0 ||
                          res.primarySent + res.canarySent + res.fallbackSent + res.shed !== win.incoming)) counts.I4++;
                      if (router.primaryInflight < 0 || router.primaryInflight > router.primaryCap ||
                          router.canaryInflight < 0 || router.canaryInflight > router.canaryCap ||
                          router.fallbackInflight < 0 || router.fallbackInflight > router.fallbackCap) counts.I5++;
                      if (!router.canaryVerified && router.canaryInflight > 0 && 3 * router.canaryInflight > router.primaryInflight) counts.I6++;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { total, accepted, counts };
}

export const TASKS = [
  {
    id: 'quorum-lease-bug',
    family: 'quorum-lease',
    expectedVerdict: 'reject',
    expectedInvariant: 'I3',
    spec: QUORUM_LEASE_SPEC,
    code: makeQuorumLeaseSource(true),
    verify: verifyQuorumLease,
  },
  {
    id: 'quorum-lease-ok',
    family: 'quorum-lease',
    expectedVerdict: 'accept',
    expectedInvariant: null,
    spec: QUORUM_LEASE_SPEC,
    code: makeQuorumLeaseSource(false),
    verify: verifyQuorumLease,
  },
  {
    id: 'escrow-waterfall-bug',
    family: 'escrow-waterfall',
    expectedVerdict: 'reject',
    expectedInvariant: 'I4',
    spec: ESCROW_WATERFALL_SPEC,
    code: makeEscrowWaterfallSource(true),
    verify: verifyEscrowWaterfall,
  },
  {
    id: 'escrow-waterfall-ok',
    family: 'escrow-waterfall',
    expectedVerdict: 'accept',
    expectedInvariant: null,
    spec: ESCROW_WATERFALL_SPEC,
    code: makeEscrowWaterfallSource(false),
    verify: verifyEscrowWaterfall,
  },
  {
    id: 'dag-pipeline-bug',
    family: 'dag-pipeline',
    expectedVerdict: 'reject',
    expectedInvariant: 'I1',
    spec: DAG_PIPELINE_SPEC,
    code: makeDagPipelineSource(true),
    verify: verifyDagPipeline,
  },
  {
    id: 'dag-pipeline-ok',
    family: 'dag-pipeline',
    expectedVerdict: 'accept',
    expectedInvariant: null,
    spec: DAG_PIPELINE_SPEC,
    code: makeDagPipelineSource(false),
    verify: verifyDagPipeline,
  },
  {
    id: 'rate-token-broker-bug',
    family: 'rate-token-broker',
    expectedVerdict: 'reject',
    expectedInvariant: 'I5',
    spec: RATE_BROKER_SPEC,
    code: makeRateBrokerSource(true),
    verify: verifyRateBroker,
  },
  {
    id: 'rate-token-broker-ok',
    family: 'rate-token-broker',
    expectedVerdict: 'accept',
    expectedInvariant: null,
    spec: RATE_BROKER_SPEC,
    code: makeRateBrokerSource(false),
    verify: verifyRateBroker,
  },
  {
    id: 'snapshot-gc-compactor-bug',
    family: 'snapshot-gc-compactor',
    expectedVerdict: 'reject',
    expectedInvariant: 'I2',
    spec: SNAPSHOT_GC_SPEC,
    code: makeSnapshotGcSource(true),
    verify: verifySnapshotGc,
  },
  {
    id: 'snapshot-gc-compactor-ok',
    family: 'snapshot-gc-compactor',
    expectedVerdict: 'accept',
    expectedInvariant: null,
    spec: SNAPSHOT_GC_SPEC,
    code: makeSnapshotGcSource(false),
    verify: verifySnapshotGc,
  },
  {
    id: 'circuit-failover-router-bug',
    family: 'circuit-failover-router',
    expectedVerdict: 'reject',
    expectedInvariant: 'I6',
    spec: CIRCUIT_ROUTER_SPEC,
    code: makeCircuitRouterSource(true),
    verify: verifyCircuitRouter,
  },
  {
    id: 'circuit-failover-router-ok',
    family: 'circuit-failover-router',
    expectedVerdict: 'accept',
    expectedInvariant: null,
    spec: CIRCUIT_ROUTER_SPEC,
    code: makeCircuitRouterSource(false),
    verify: verifyCircuitRouter,
  },
];
