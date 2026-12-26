// Tasks 1-4 for observer-residuals prospective study:
// 1. escrow-slash      (createEscrowVault)
// 2. shard-rebalance   (createShardAllocator)
// 3. orderbook-amend   (createMarginBook)
// 4. wal-compactor     (createWalBuffer)

const ESCROW_ORACLE = `function createEscrowVault(initialSupply) {
  let treasury = initialSupply;
  let feeVault = 0;
  let slashedPool = 0;
  const wallets = new Map();
  const deals = new Map();

  function ensureWallet(id) {
    if (!wallets.has(id)) wallets.set(id, { avail: 0, rebateCredits: 0, sellerActive: 0 });
    return wallets.get(id);
  }

  return {
    fundWallet(userId, amount, promoRebate = 0) {
      const total = amount + promoRebate;
      if (amount < 0 || promoRebate < 0 || total <= 0 || total > treasury) return false;
      const w = ensureWallet(userId);
      treasury -= total;
      w.avail += amount;
      w.rebateCredits += promoRebate;
      return true;
    },
    openDeal(dealId, buyerId, sellerId, principal, feeBps) {
      if (deals.has(dealId) || principal <= 0 || buyerId === sellerId) return false;
      const buyer = ensureWallet(buyerId);
      const seller = ensureWallet(sellerId);
      const fee = Math.ceil((principal * feeBps) / 10000);
      const creditUsed = Math.min(buyer.rebateCredits, fee);
      const cashLocked = principal + (fee - creditUsed);
      if (buyer.avail < cashLocked) return false;
      buyer.avail -= cashLocked;
      buyer.rebateCredits -= creditUsed;
      seller.sellerActive += 1;
      deals.set(dealId, { buyerId, sellerId, principal, fee, creditUsed, cashLocked });
      return true;
    },
    partialRelease(dealId, releasePrincipal) {
      const d = deals.get(dealId);
      if (!d || releasePrincipal <= 0 || releasePrincipal >= d.principal) return false;
      const seller = ensureWallet(d.sellerId);
      const releaseFee = Math.floor((d.fee * releasePrincipal) / d.principal);
      const creditConsumed = Math.min(d.creditUsed, releaseFee);
      const cashFeeConsumed = releaseFee - creditConsumed;
      seller.avail += releasePrincipal;
      feeVault += releaseFee;
      d.principal -= releasePrincipal;
      d.fee -= releaseFee;
      d.creditUsed -= creditConsumed;
      d.cashLocked -= (releasePrincipal + cashFeeConsumed);
      return true;
    },
    settleDeal(dealId) {
      const d = deals.get(dealId);
      if (!d) return false;
      const seller = ensureWallet(d.sellerId);
      seller.avail += d.principal;
      feeVault += d.fee;
      seller.sellerActive -= 1;
      deals.delete(dealId);
      return true;
    },
    cancelDeal(dealId) {
      const d = deals.get(dealId);
      if (!d) return false;
      const buyer = ensureWallet(d.buyerId);
      const seller = ensureWallet(d.sellerId);
      buyer.avail += d.cashLocked;
      buyer.rebateCredits += d.creditUsed;
      seller.sellerActive -= 1;
      deals.delete(dealId);
      return true;
    },
    slashDeal(dealId, slashBps) {
      const d = deals.get(dealId);
      if (!d || slashBps < 0 || slashBps > 10000) return false;
      const buyer = ensureWallet(d.buyerId);
      const seller = ensureWallet(d.sellerId);
      const penalty = Math.floor((d.principal * slashBps) / 10000);
      slashedPool += penalty;
      feeVault += d.fee;
      buyer.avail += (d.principal - penalty);
      seller.sellerActive -= 1;
      deals.delete(dealId);
      return true;
    },
    snapshot() {
      let walletAvail = 0, walletCredits = 0, sellerActiveSum = 0;
      for (const w of wallets.values()) {
        walletAvail += w.avail;
        walletCredits += w.rebateCredits;
        sellerActiveSum += w.sellerActive;
      }
      let lockedPrincipal = 0, lockedFee = 0;
      for (const d of deals.values()) {
        lockedPrincipal += d.principal;
        lockedFee += d.fee;
      }
      return {
        initialSupply, treasury, feeVault, slashedPool,
        walletAvail, walletCredits, lockedPrincipal, lockedFee,
        activeDeals: deals.size, sellerActiveSum,
      };
    },
  };
}`;

const ESCROW_BUGGY = ESCROW_ORACLE.replace(
`      const creditConsumed = Math.min(d.creditUsed, releaseFee);
      const cashFeeConsumed = releaseFee - creditConsumed;
      seller.avail += releasePrincipal;
      feeVault += releaseFee;
      d.principal -= releasePrincipal;
      d.fee -= releaseFee;
      d.creditUsed -= creditConsumed;
      d.cashLocked -= (releasePrincipal + cashFeeConsumed);`,
`      seller.avail += releasePrincipal;
      feeVault += releaseFee;
      d.principal -= releasePrincipal;
      d.fee -= releaseFee;`
);

const SHARD_ORACLE = `function createShardAllocator(totalSlots) {
  let freeSlots = totalSlots;
  let quarantinedSlots = 0;
  let epoch = 0;
  const nodes = new Map();
  const tenants = new Map();

  return {
    addNode(nodeId, capSlots) {
      if (nodes.has(nodeId) || capSlots <= 0) return false;
      nodes.set(nodeId, { cap: capSlots, assigned: 0, pinnedSlots: 0, draining: false });
      return true;
    },
    placeTenant(tenantId, nodeId, slots, pinned = false) {
      const node = nodes.get(nodeId);
      if (!node || node.draining || tenants.has(tenantId) || slots <= 0) return false;
      if (freeSlots < slots || node.assigned + slots > node.cap) return false;
      if (pinned && node.pinnedSlots + slots > Math.floor(node.cap / 2)) return false;
      freeSlots -= slots;
      node.assigned += slots;
      if (pinned) node.pinnedSlots += slots;
      tenants.set(tenantId, { nodeId, slots, pinned: Boolean(pinned) });
      return true;
    },
    scaleTenant(tenantId, nextSlots) {
      const t = tenants.get(tenantId);
      if (!t || nextSlots <= 0) return false;
      const node = nodes.get(t.nodeId);
      const delta = nextSlots - t.slots;
      if (delta > 0 && (node.draining || freeSlots < delta || node.assigned + delta > node.cap)) return false;
      if (delta > 0 && t.pinned && node.pinnedSlots + delta > Math.floor(node.cap / 2)) return false;
      freeSlots -= delta;
      node.assigned += delta;
      if (t.pinned) node.pinnedSlots += delta;
      t.slots = nextSlots;
      return true;
    },
    setTenantPin(tenantId, flag) {
      const t = tenants.get(tenantId);
      if (!t) return false;
      const next = Boolean(flag);
      if (t.pinned === next) return true;
      const node = nodes.get(t.nodeId);
      node.pinnedSlots += next ? t.slots : -t.slots;
      t.pinned = next;
      return true;
    },
    quarantineFreeSlots(count) {
      if (count <= 0 || freeSlots < count) return false;
      freeSlots -= count;
      quarantinedSlots += count;
      return true;
    },
    evacuateNode(srcNodeId, dstNodeId) {
      const src = nodes.get(srcNodeId);
      const dst = nodes.get(dstNodeId);
      if (!src || !dst || srcNodeId === dstNodeId || dst.draining) return false;
      src.draining = true;
      let moved = 0;
      for (const t of tenants.values()) {
        if (t.nodeId !== srcNodeId || t.pinned) continue;
        if (dst.assigned + t.slots > dst.cap) continue;
        src.assigned -= t.slots;
        dst.assigned += t.slots;
        t.nodeId = dstNodeId;
        moved += t.slots;
      }
      epoch += 1;
      return moved > 0;
    },
    removeTenant(tenantId) {
      const t = tenants.get(tenantId);
      if (!t) return false;
      const node = nodes.get(t.nodeId);
      node.assigned -= t.slots;
      if (t.pinned) node.pinnedSlots -= t.slots;
      freeSlots += t.slots;
      tenants.delete(tenantId);
      return true;
    },
    snapshot() {
      let nodeAssignedSum = 0, nodePinnedSum = 0;
      for (const n of nodes.values()) {
        nodeAssignedSum += n.assigned;
        nodePinnedSum += n.pinnedSlots;
      }
      let tenantSlotSum = 0, tenantPinnedSum = 0;
      for (const t of tenants.values()) {
        tenantSlotSum += t.slots;
        if (t.pinned) tenantPinnedSum += t.slots;
      }
      return {
        totalSlots, freeSlots, quarantinedSlots, epoch,
        nodeAssignedSum, nodePinnedSum, tenantSlotSum, tenantPinnedSum,
      };
    },
  };
}`;

const SHARD_BUGGY = SHARD_ORACLE.replace(
`      freeSlots -= delta;
      node.assigned += delta;
      if (t.pinned) node.pinnedSlots += delta;
      t.slots = nextSlots;`,
`      freeSlots -= delta;
      node.assigned += delta;
      t.slots = nextSlots;`
);

const ORDERBOOK_ORACLE = `function createMarginBook(houseReserve) {
  let totalInjected = houseReserve;
  let collectedFees = 0;
  let tradeSeq = 0;
  const traders = new Map();
  const orders = new Map();

  function calcFee(notional) {
    return Math.ceil(notional * 0.02);
  }

  return {
    deposit(traderId, cash) {
      if (cash <= 0) return false;
      const t = traders.get(traderId) ?? { free: 0, locked: 0, openCount: 0 };
      t.free += cash;
      totalInjected += cash;
      traders.set(traderId, t);
      return true;
    },
    placeBid(orderId, traderId, qty, limitPrice) {
      const t = traders.get(traderId);
      if (!t || orders.has(orderId) || qty <= 0 || limitPrice <= 0) return false;
      const feeRes = calcFee(qty * limitPrice);
      const lock = qty * limitPrice + feeRes;
      if (t.free < lock) return false;
      t.free -= lock;
      t.locked += lock;
      t.openCount += 1;
      orders.set(orderId, { traderId, side: 'bid', qty, price: limitPrice, feeRes });
      return true;
    },
    placeAsk(orderId, traderId, qty, askPrice) {
      const t = traders.get(traderId);
      if (!t || orders.has(orderId) || qty <= 0 || askPrice <= 0) return false;
      const depositBond = qty * askPrice;
      if (t.free < depositBond) return false;
      t.free -= depositBond;
      t.locked += depositBond;
      t.openCount += 1;
      orders.set(orderId, { traderId, side: 'ask', qty, price: askPrice, feeRes: 0 });
      return true;
    },
    matchCross(bidId, askId, fillQty) {
      const bid = orders.get(bidId);
      const ask = orders.get(askId);
      if (!bid || !ask || bid.side !== 'bid' || ask.side !== 'ask') return false;
      if (bid.price < ask.price || fillQty <= 0 || fillQty > Math.min(bid.qty, ask.qty)) return false;
      const buyer = traders.get(bid.traderId);
      const seller = traders.get(ask.traderId);
      const execPrice = ask.price;
      const nextBidQty = bid.qty - fillQty;
      const nextBidFeeRes = nextBidQty > 0 ? calcFee(nextBidQty * bid.price) : 0;
      const releasedFeeRes = bid.feeRes - nextBidFeeRes;
      const actualFee = Math.min(releasedFeeRes, calcFee(fillQty * execPrice));
      const buyerUnlock = fillQty * bid.price + releasedFeeRes;
      const sellerUnlock = fillQty * ask.price;
      buyer.locked -= buyerUnlock;
      buyer.free += (fillQty * (bid.price - execPrice)) + (releasedFeeRes - actualFee);
      seller.locked -= sellerUnlock;
      seller.free += sellerUnlock + (fillQty * execPrice);
      collectedFees += actualFee;
      bid.qty = nextBidQty;
      bid.feeRes = nextBidFeeRes;
      ask.qty -= fillQty;
      if (bid.qty === 0) { buyer.openCount -= 1; orders.delete(bidId); }
      if (ask.qty === 0) { seller.openCount -= 1; orders.delete(askId); }
      tradeSeq += 1;
      return true;
    },
    cancelOrder(orderId) {
      const ord = orders.get(orderId);
      if (!ord) return false;
      const t = traders.get(ord.traderId);
      const locked = ord.qty * ord.price + ord.feeRes;
      t.locked -= locked;
      t.free += locked;
      t.openCount -= 1;
      orders.delete(orderId);
      return true;
    },
    snapshot() {
      let traderFreeSum = 0, traderLockedSum = 0, openCountSum = 0;
      for (const t of traders.values()) {
        traderFreeSum += t.free;
        traderLockedSum += t.locked;
        openCountSum += t.openCount;
      }
      let orderCollateralSum = 0;
      for (const o of orders.values()) {
        orderCollateralSum += o.qty * o.price + o.feeRes;
      }
      return {
        totalInjected, houseReserve, collectedFees, tradeSeq,
        traderFreeSum, traderLockedSum, orderCollateralSum,
        activeOrders: orders.size, openCountSum,
      };
    },
  };
}`;

const ORDERBOOK_BUGGY = ORDERBOOK_ORACLE.replace(
  '      buyer.free += (fillQty * (bid.price - execPrice)) + (releasedFeeRes - actualFee);',
  '      buyer.free += fillQty * (bid.price - execPrice);'
);

const WAL_ORACLE = `function createWalBuffer(bufferCapBytes) {
  let liveBytes = 0;
  let reclaimedBytes = 0;
  let checkpointLsn = 0;
  let nextLsn = 1;
  let activeSegId = 'seg-1';
  let segCounter = 1;
  const segments = new Map([['seg-1', { sealed: false, bytes: 0, records: [] }]]);
  const keyIndex = new Map();

  return {
    appendPut(key, sizeBytes) {
      if (sizeBytes <= 0 || liveBytes + sizeBytes > bufferCapBytes) return false;
      const seg = segments.get(activeSegId);
      const lsn = nextLsn++;
      seg.records.push({ lsn, key, sizeBytes, kind: 'put' });
      seg.bytes += sizeBytes;
      liveBytes += sizeBytes;
      keyIndex.set(key, { lsn, sizeBytes, segId: activeSegId });
      return true;
    },
    appendDelete(key) {
      if (!keyIndex.has(key) || liveBytes + 4 > bufferCapBytes) return false;
      const seg = segments.get(activeSegId);
      const lsn = nextLsn++;
      seg.records.push({ lsn, key, sizeBytes: 4, kind: 'del' });
      seg.bytes += 4;
      liveBytes += 4;
      keyIndex.delete(key);
      return true;
    },
    rollSegment() {
      const cur = segments.get(activeSegId);
      if (cur.records.length === 0) return false;
      cur.sealed = true;
      segCounter += 1;
      activeSegId = 'seg-' + segCounter;
      segments.set(activeSegId, { sealed: false, bytes: 0, records: [] });
      return true;
    },
    compactSegment(segId) {
      const seg = segments.get(segId);
      if (!seg || !seg.sealed) return false;
      const kept = [];
      let keptBytes = 0;
      for (const rec of seg.records) {
        const live = keyIndex.get(rec.key);
        if (rec.kind === 'put' && live && live.lsn === rec.lsn) {
          kept.push(rec);
          keptBytes += rec.sizeBytes;
        }
      }
      const droppedBytes = seg.bytes - keptBytes;
      liveBytes -= droppedBytes;
      reclaimedBytes += droppedBytes;
      if (kept.length === 0) {
        segments.delete(segId);
        return true;
      }
      seg.records = kept;
      seg.bytes = keptBytes;
      return true;
    },
    advanceCheckpoint() {
      let maxSealedLsn = checkpointLsn;
      for (const seg of segments.values()) {
        if (!seg.sealed) continue;
        for (const r of seg.records) {
          if (r.lsn > maxSealedLsn) maxSealedLsn = r.lsn;
        }
      }
      checkpointLsn = maxSealedLsn;
      return checkpointLsn;
    },
    snapshot() {
      let segmentByteSum = 0;
      for (const s of segments.values()) segmentByteSum += s.bytes;
      let indexedByteSum = 0;
      for (const v of keyIndex.values()) indexedByteSum += v.sizeBytes;
      return {
        bufferCapBytes, liveBytes, segmentByteSum, indexedByteSum,
        reclaimedBytes, checkpointLsn, nextLsn,
        segmentCount: segments.size, liveKeys: keyIndex.size,
      };
    },
  };
}`;

const WAL_BUGGY = WAL_ORACLE.replace(
`      const droppedBytes = seg.bytes - keptBytes;
      liveBytes -= droppedBytes;
      reclaimedBytes += droppedBytes;
      if (kept.length === 0) {
        segments.delete(segId);
        return true;
      }`,
`      if (kept.length === 0) {
        segments.delete(segId);
        return true;
      }
      const droppedBytes = seg.bytes - keptBytes;
      liveBytes -= droppedBytes;
      reclaimedBytes += droppedBytes;`
);

export const TASKS_A = [
  {
    id: 'escrow-slash',
    fnName: 'createEscrowVault',
    initArgs: [1000],
    oracleCode: ESCROW_ORACLE,
    buggyCode: ESCROW_BUGGY,
    contract: [
      '`createEscrowVault(initialSupply)` manages funded buyer/seller wallets, fee-rebate credits, partial deal releases, full settlements, cancellations, and dispute slashing.',
      'Public contract invariants:',
      '- `INV-1` (Supply conservation): `treasury + feeVault + slashedPool + walletAvail + walletCredits + lockedPrincipal + lockedFee === initialSupply` after every transition.',
      '- `INV-2` (Active deal index): `activeDeals === sellerActiveSum` and all balances are non-negative.',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Total supply conservation',
        check(after) {
          const sum = after.treasury + after.feeVault + after.slashedPool + after.walletAvail + after.walletCredits + after.lockedPrincipal + after.lockedFee;
          return sum === after.initialSupply
            ? { ok: true }
            : { ok: false, expected: after.initialSupply, actual: sum, residual: sum - after.initialSupply, detail: 'sum of treasury, pools, wallets, and locked deals must equal initialSupply' };
        },
      },
      {
        id: 'INV-2',
        name: 'Seller active count bijection',
        check(after) {
          for (const field of ['treasury', 'feeVault', 'slashedPool', 'walletAvail', 'walletCredits', 'lockedPrincipal', 'lockedFee']) {
            if (after[field] < 0) {
              return { ok: false, expected: '>= 0', actual: after[field], residual: after[field], detail: `${field} must be non-negative` };
            }
          }
          return after.activeDeals === after.sellerActiveSum
            ? { ok: true }
            : { ok: false, expected: after.activeDeals, actual: after.sellerActiveSum, residual: after.sellerActiveSum - after.activeDeals, detail: 'sellerActiveSum must equal activeDeals' };
        },
      },
    ],
    unitTestInstances: ['v1', 'v2'],
    unitTestsCode: [
      'const v1 = createEscrowVault(500); v1.fundWallet("b", 200, 10); v1.openDeal("d1", "b", "s", 100, 500); v1.partialRelease("d1", 40); v1.settleDeal("d1");',
      'const v2 = createEscrowVault(500); v2.fundWallet("b", 150, 5); v2.openDeal("d2", "b", "s", 80, 500); v2.cancelDeal("d2");',
    ].join('\n'),
    ops24: [
      { op: 'fundWallet', args: ['b1', 300, 15] },
      { op: 'fundWallet', args: ['b2', 250, 10] },
      { op: 'fundWallet', args: ['s1', 50, 0] },
      { op: 'openDeal', args: ['D1', 'b1', 's1', 120, 500] }, // fee=6, creditUsed=6, cashLocked=120
      { op: 'openDeal', args: ['D2', 'b2', 's1', 100, 400] }, // fee=4, creditUsed=4, cashLocked=100
      { op: 'partialRelease', args: ['D1', 50] },             // releases 50 principal + 2 fee
      { op: 'settleDeal', args: ['D2'] },
      { op: 'openDeal', args: ['D3', 'b1', 's2', 90, 500] },  // fee=5, creditUsed=5, cashLocked=90
      { op: 'cancelDeal', args: ['D1'] },                     // Step 9: t*=9! D1 had partialRelease(50) earlier -> refunds original 120+6 instead of remaining 70+4!
      { op: 'openDeal', args: ['D4', 'b1', 's1', 150, 400] }, // b1 now has +52 phantom cash -> D4 succeeds when b1 only had 140!
      { op: 'partialRelease', args: ['D3', 30] },
      { op: 'slashDeal', args: ['D3', 2500] },
      { op: 'fundWallet', args: ['b3', 200, 5] },
      { op: 'openDeal', args: ['D5', 'b3', 's2', 110, 500] },
      { op: 'partialRelease', args: ['D4', 60] },
      { op: 'settleDeal', args: ['D4'] },
      { op: 'partialRelease', args: ['D5', 40] },
      { op: 'settleDeal', args: ['D5'] },
      { op: 'openDeal', args: ['D6', 'b2', 's2', 80, 500] },
      { op: 'slashDeal', args: ['D6', 5000] },
      { op: 'openDeal', args: ['D7', 'b3', 's1', 60, 500] },
      { op: 'cancelDeal', args: ['D7'] },
      { op: 'openDeal', args: ['D8', 'b2', 's1', 50, 400] },
      { op: 'settleDeal', args: ['D8'] },
    ],
    hiddenSequences: [
      [
        { op: 'fundWallet', args: ['u1', 200, 4] },
        { op: 'openDeal', args: ['X1', 'u1', 'u2', 100, 1000] }, // fee=10, creditUsed=4, cashLocked=106
        { op: 'partialRelease', args: ['X1', 50] },              // releaseFee=5 -> consumes 4 credit + 1 cash!
        { op: 'cancelDeal', args: ['X1'] },
      ],
      [
        { op: 'fundWallet', args: ['a', 400, 20] },
        { op: 'openDeal', args: ['Y1', 'a', 'b', 200, 500] },
        { op: 'partialRelease', args: ['Y1', 80] },
        { op: 'partialRelease', args: ['Y1', 60] },
        { op: 'cancelDeal', args: ['Y1'] },
      ],
    ],
  },
  {
    id: 'shard-rebalance',
    fnName: 'createShardAllocator',
    initArgs: [200],
    oracleCode: SHARD_ORACLE,
    buggyCode: SHARD_BUGGY,
    contract: [
      '`createShardAllocator(totalSlots)` places, scales, pins/unpins, and evacuates tenant shard allocations across capacity-bounded nodes.',
      'Public contract invariants:',
      '- `INV-1` (Slot conservation): `freeSlots + quarantinedSlots + nodeAssignedSum === totalSlots`.',
      '- `INV-2` (Node-tenant & pin bijection): `nodeAssignedSum === tenantSlotSum` and `nodePinnedSum === tenantPinnedSum` (with `0 <= nodePinnedSum <= nodeAssignedSum`).',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Cluster slot conservation',
        check(after) {
          const sum = after.freeSlots + after.quarantinedSlots + after.nodeAssignedSum;
          return sum === after.totalSlots
            ? { ok: true }
            : { ok: false, expected: after.totalSlots, actual: sum, residual: sum - after.totalSlots, detail: 'freeSlots + quarantinedSlots + nodeAssignedSum must equal totalSlots' };
        },
      },
      {
        id: 'INV-2',
        name: 'Node assigned and pinned sums match tenants',
        check(after) {
          if (after.nodePinnedSum < 0 || after.nodePinnedSum > after.nodeAssignedSum) {
            const bound = after.nodePinnedSum < 0 ? 0 : after.nodeAssignedSum;
            return {
              ok: false, expected: bound, actual: after.nodePinnedSum,
              residual: after.nodePinnedSum - bound,
              detail: '0 <= nodePinnedSum <= nodeAssignedSum',
            };
          }
          if (after.nodeAssignedSum !== after.tenantSlotSum || after.nodePinnedSum !== after.tenantPinnedSum) {
            return {
              ok: false,
              expected: { assigned: after.tenantSlotSum, pinned: after.tenantPinnedSum },
              actual: { assigned: after.nodeAssignedSum, pinned: after.nodePinnedSum },
              residual: { assignedDelta: after.nodeAssignedSum - after.tenantSlotSum, pinnedDelta: after.nodePinnedSum - after.tenantPinnedSum },
              detail: 'nodeAssignedSum===tenantSlotSum && nodePinnedSum===tenantPinnedSum',
            };
          }
          return { ok: true };
        },
      },
    ],
    unitTestInstances: ['a1', 'a2'],
    unitTestsCode: [
      'const a1 = createShardAllocator(100); a1.addNode("n1", 60); a1.placeTenant("t1", "n1", 20, false); a1.scaleTenant("t1", 35);',
      'const a2 = createShardAllocator(100); a2.addNode("n1", 50); a2.addNode("n2", 50); a2.placeTenant("t1", "n1", 20, true); a2.setTenantPin("t1", false); a2.evacuateNode("n1", "n2");',
    ].join('\n'),
    ops24: [
      { op: 'addNode', args: ['n1', 90] },
      { op: 'addNode', args: ['n2', 90] },
      { op: 'addNode', args: ['n3', 80] },
      { op: 'placeTenant', args: ['t1', 'n1', 20, false] },
      { op: 'placeTenant', args: ['t2', 'n1', 20, true] },
      { op: 'placeTenant', args: ['t3', 'n2', 30, false] },
      { op: 'scaleTenant', args: ['t1', 25] },
      { op: 'scaleTenant', args: ['t2', 32] }, // Step 8: t*=8! t2 pinned 20->32 (pin cap=45); bug leaves n1.pinnedSlots=20!
      { op: 'quarantineFreeSlots', args: [15] },
      { op: 'placeTenant', args: ['t4', 'n2', 25, false] },
      { op: 'placeTenant', args: ['t_pin', 'n1', 20, true] }, // 32+20=52 > 45 (FAILS under oracle; 20+20=40 <= 45 SUCCEEDS under bug!)
      { op: 'evacuateNode', args: ['n1', 'n3'] },
      { op: 'placeTenant', args: ['t5', 'n3', 10, true] },
      { op: 'scaleTenant', args: ['t5', 18] },
      { op: 'scaleTenant', args: ['t3', 20] },
      { op: 'setTenantPin', args: ['t4', true] },
      { op: 'scaleTenant', args: ['t4', 15] },
      { op: 'evacuateNode', args: ['n2', 'n3'] },
      { op: 'removeTenant', args: ['t1'] },
      { op: 'addNode', args: ['n4', 90] },
      { op: 'placeTenant', args: ['t6', 'n4', 20, true] },
      { op: 'scaleTenant', args: ['t6', 30] },
      { op: 'removeTenant', args: ['t6'] },
      { op: 'removeTenant', args: ['t5'] },
    ],
    hiddenSequences: [
      [
        { op: 'addNode', args: ['a', 100] },
        { op: 'placeTenant', args: ['x', 'a', 30, true] },
        { op: 'scaleTenant', args: ['x', 50] },
        { op: 'scaleTenant', args: ['x', 15] },
        { op: 'removeTenant', args: ['x'] },
      ],
      [
        { op: 'addNode', args: ['a', 80] },
        { op: 'addNode', args: ['b', 80] },
        { op: 'placeTenant', args: ['y', 'a', 20, false] },
        { op: 'setTenantPin', args: ['y', true] },
        { op: 'scaleTenant', args: ['y', 45] },
        { op: 'setTenantPin', args: ['y', false] },
        { op: 'evacuateNode', args: ['a', 'b'] },
      ],
    ],
  },
  {
    id: 'orderbook-amend',
    fnName: 'createMarginBook',
    initArgs: [100],
    oracleCode: ORDERBOOK_ORACLE,
    buggyCode: ORDERBOOK_BUGGY,
    contract: [
      '`createMarginBook(houseReserve)` manages trader cash deposits, collateralized bid/ask orders (2% ceiling buyer fee reserve), partial/full cross matching at resting ask price, and cancellations.',
      'Public contract invariants:',
      '- `INV-1` (Cash & fee conservation): `houseReserve + collectedFees + traderFreeSum + traderLockedSum === totalInjected`.',
      '- `INV-2` (Collateral & order count bijection): `traderLockedSum === orderCollateralSum` and `openCountSum === activeOrders`.',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Collateral and fee conservation',
        check(after) {
          const sum = after.houseReserve + after.collectedFees + after.traderFreeSum + after.traderLockedSum;
          return sum === after.totalInjected
            ? { ok: true }
            : { ok: false, expected: after.totalInjected, actual: sum, residual: sum - after.totalInjected, detail: 'houseReserve + collectedFees + traderFreeSum + traderLockedSum must equal totalInjected' };
        },
      },
      {
        id: 'INV-2',
        name: 'Locked margin matches resting orders',
        check(after) {
          if (after.traderLockedSum !== after.orderCollateralSum || after.openCountSum !== after.activeOrders) {
            return {
              ok: false,
              expected: { locked: after.orderCollateralSum, count: after.activeOrders },
              actual: { locked: after.traderLockedSum, count: after.openCountSum },
              residual: after.traderLockedSum - after.orderCollateralSum,
              detail: 'traderLockedSum===orderCollateralSum && openCountSum===activeOrders',
            };
          }
          return { ok: true };
        },
      },
    ],
    unitTestInstances: ['b1', 'b2'],
    unitTestsCode: [
      'const b1 = createMarginBook(50); b1.deposit("t1", 500); b1.deposit("t2", 500); b1.placeBid("o1", "t1", 5, 40); b1.placeAsk("o2", "t2", 5, 40); b1.matchCross("o1", "o2", 5);',
      'const b2 = createMarginBook(50); b2.deposit("t1", 300); b2.placeBid("o1", "t1", 4, 50); b2.cancelOrder("o1");',
    ].join('\n'),
    ops24: [
      { op: 'deposit', args: ['alice', 868] },
      { op: 'deposit', args: ['bob', 1000] },
      { op: 'deposit', args: ['carol', 800] },
      { op: 'placeBid', args: ['B1', 'alice', 5, 50] },
      { op: 'placeAsk', args: ['A1', 'bob', 5, 50] },
      { op: 'matchCross', args: ['B1', 'A1', 5] },
      { op: 'placeBid', args: ['B2', 'alice', 10, 60] },
      { op: 'placeAsk', args: ['A2', 'carol', 6, 40] },
      { op: 'placeAsk', args: ['A3', 'bob', 4, 55] },
      { op: 'matchCross', args: ['B2', 'A2', 5] },
      { op: 'matchCross', args: ['B2', 'A3', 4] },
      { op: 'cancelOrder', args: ['B2'] },
      { op: 'cancelOrder', args: ['A2'] },
      { op: 'placeBid', args: ['B3', 'carol', 8, 70] },
      { op: 'placeAsk', args: ['A4', 'alice', 3, 50] },
      { op: 'matchCross', args: ['B3', 'A4', 3] },
      { op: 'cancelOrder', args: ['B3'] },
      { op: 'placeAsk', args: ['A5', 'carol', 5, 45] },
      { op: 'placeBid', args: ['B4', 'bob', 4, 55] },
      { op: 'matchCross', args: ['B4', 'A5', 4] },
      { op: 'cancelOrder', args: ['A5'] },
      { op: 'placeAsk', args: ['A6', 'alice', 1, 335] },
      { op: 'placeBid', args: ['B5', 'bob', 1, 335] },
      { op: 'matchCross', args: ['B5', 'A6', 1] },
    ],
    hiddenSequences: [
      [
        { op: 'deposit', args: ['u1', 1000] },
        { op: 'deposit', args: ['u2', 1000] },
        { op: 'placeBid', args: ['b', 'u1', 10, 90] },
        { op: 'placeAsk', args: ['a', 'u2', 10, 50] },
        { op: 'matchCross', args: ['b', 'a', 7] },
        { op: 'cancelOrder', args: ['b'] },
        { op: 'cancelOrder', args: ['a'] },
      ],
      [
        { op: 'deposit', args: ['x', 500] },
        { op: 'deposit', args: ['y', 500] },
        { op: 'placeBid', args: ['b1', 'x', 3, 100] },
        { op: 'placeAsk', args: ['a1', 'y', 3, 60] },
        { op: 'matchCross', args: ['b1', 'a1', 3] },
      ],
    ],
  },
  {
    id: 'wal-compactor',
    fnName: 'createWalBuffer',
    initArgs: [240],
    oracleCode: WAL_ORACLE,
    buggyCode: WAL_BUGGY,
    contract: [
      '`createWalBuffer(bufferCapBytes)` appends put/tombstone records into active log segments, rolls sealed segments, compacts stale/deleted entries from sealed segments, and advances checkpoints.',
      'Public contract invariants:',
      '- `INV-1` (Segment byte accounting): `liveBytes === segmentByteSum` and `0 <= liveBytes <= bufferCapBytes`.',
      '- `INV-2` (Index & LSN bounds): `indexedByteSum <= liveBytes` and `0 <= checkpointLsn < nextLsn`.',
    ].join('\n'),
    invariants: [
      {
        id: 'INV-1',
        name: 'Buffer liveBytes matches sum of live segment bytes',
        check(after) {
          if (after.liveBytes !== after.segmentByteSum || after.liveBytes < 0 || after.liveBytes > after.bufferCapBytes) {
            return {
              ok: false,
              expected: after.segmentByteSum,
              actual: after.liveBytes,
              residual: after.liveBytes - after.segmentByteSum,
              detail: 'liveBytes must equal segmentByteSum within [0, bufferCapBytes]',
            };
          }
          return { ok: true };
        },
      },
      {
        id: 'INV-2',
        name: 'Indexed live key bytes bounded by liveBytes',
        check(after) {
          if (after.checkpointLsn < 0 || after.checkpointLsn >= after.nextLsn) {
            const bound = after.checkpointLsn < 0 ? 0 : after.nextLsn - 1;
            return {
              ok: false, expected: bound, actual: after.checkpointLsn,
              residual: after.checkpointLsn - bound,
              detail: '0 <= checkpointLsn < nextLsn',
            };
          }
          if (after.indexedByteSum > after.liveBytes) {
            return {
              ok: false,
              expected: `indexedByteSum <= ${after.liveBytes}`,
              actual: after.indexedByteSum,
              residual: after.indexedByteSum - after.liveBytes,
              detail: 'indexedByteSum <= liveBytes',
            };
          }
          return { ok: true };
        },
      },
    ],
    unitTestInstances: ['w1', 'w2'],
    unitTestsCode: [
      'const w1 = createWalBuffer(200); w1.appendPut("k1", 40); w1.appendPut("k2", 50); w1.rollSegment(); w1.appendPut("k1", 30); w1.compactSegment("seg-1");',
      'const w2 = createWalBuffer(200); w2.appendPut("a", 30); w2.rollSegment(); w2.advanceCheckpoint();',
    ].join('\n'),
    ops24: [
      { op: 'appendPut', args: ['k1', 45] },
      { op: 'appendPut', args: ['k2', 35] },
      { op: 'rollSegment', args: [] },           // seg-1 sealed with k1(45), k2(35) = 80B
      { op: 'appendPut', args: ['k1', 40] },     // supersedes k1 in seg-1
      { op: 'appendPut', args: ['k3', 30] },
      { op: 'compactSegment', args: ['seg-1'] }, // k2 still live -> kept.length=1 -> works! liveBytes=35+40+30=105
      { op: 'appendDelete', args: ['k2'] },      // deletes k2 (+4B tombstone in seg-2) -> seg-1 now has 0 live keys!
      { op: 'rollSegment', args: [] },           // seg-2 sealed; seg-3 active
      { op: 'compactSegment', args: ['seg-1'] }, // Step 9: t*=9! kept.length===0 -> deletes seg-1 without subtracting 35B from liveBytes!
      { op: 'advanceCheckpoint', args: [] },
      { op: 'appendPut', args: ['k4', 50] },
      { op: 'appendPut', args: ['k5', 45] },
      { op: 'appendPut', args: ['k6', 35] },     // under bug: liveBytes=109+50+45=204 + 35 = 239 <= 240; next append fails!
      { op: 'appendPut', args: ['k7', 30] },     // FAILS under bug (239+30 > 240), SUCCEEDS under oracle (204+30=234 <= 240)!
      { op: 'rollSegment', args: [] },
      { op: 'appendDelete', args: ['k1'] },
      { op: 'appendDelete', args: ['k3'] },
      { op: 'compactSegment', args: ['seg-2'] }, // seg-2 ALSO becomes empty!
      { op: 'appendPut', args: ['k8', 40] },
      { op: 'rollSegment', args: [] },
      { op: 'advanceCheckpoint', args: [] },
      { op: 'appendPut', args: ['k4', 25] },
      { op: 'compactSegment', args: ['seg-3'] },
      { op: 'appendPut', args: ['k9', 30] },
    ],
    hiddenSequences: [
      [
        { op: 'appendPut', args: ['x', 60] },
        { op: 'rollSegment', args: [] },
        { op: 'appendDelete', args: ['x'] },
        { op: 'rollSegment', args: [] },
        { op: 'compactSegment', args: ['seg-1'] },
        { op: 'compactSegment', args: ['seg-2'] },
        { op: 'appendPut', args: ['y', 220] },
      ],
      [
        { op: 'appendPut', args: ['a', 50] },
        { op: 'appendPut', args: ['b', 50] },
        { op: 'rollSegment', args: [] },
        { op: 'appendPut', args: ['a', 20] },
        { op: 'appendPut', args: ['b', 20] },
        { op: 'compactSegment', args: ['seg-1'] },
      ],
    ],
  },
];
