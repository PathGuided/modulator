// Part 1 (Tasks 1-8): Eight `code-ok-test-wrong` (Assay-Fault) failing finish-gate snapshots
// for duhem-quine-finish-gate, reflecting the empirical ~76% Code-Right/Test-Wrong self-test
// failure regime discovered in PR #444.
// Strictly disjoint from Study S-1 (duhem-quine-assay-arbitration), scratch calibration
// (HotelOverbookUpgrade, PowerGridDemandCap), and all prior studies.
// Every `submission` has ZERO comments, defines both `solve` and `runTests`, passes 180/180
// hidden oracle vectors on `solve`, and throws a live AssertionError in `runTests(solve)`.
import { mulberry32, runFinishGateSelfTests } from './grader.mjs';

function makeAssayTask(def) {
  const st = runFinishGateSelfTests(def.submission);
  if (st.ok) {
    throw new Error(`Expected failing self-test on ${def.id}, but runTests(solve) passed!`);
  }
  return {
    ...def,
    isAssayFault: true,
    liveVmError: st.error,
  };
}

// ============================================================================
// 1. airline-voucher-expiry-fifo-assay
// ============================================================================
const SUB_1 = `function createWalletState() {
  return {
    credits: [],
    bookings: new Map(),
  };
}

function drainUnexpiredCredits(wallet, now, needed) {
  const order = [];
  let sum = 0;
  for (let i = 0; i < wallet.credits.length; i++) {
    const c = wallet.credits[i];
    if (c.rem > 0 && c.expiresAt > now) {
      order.push(c);
      sum += c.rem;
    }
  }
  if (sum < needed) return null;
  order.sort((a, b) => a.expiresAt - b.expiresAt || a.seq - b.seq);
  let left = needed;
  const slices = [];
  for (let i = 0; i < order.length && left > 0; i++) {
    const c = order[i];
    const take = c.rem < left ? c.rem : left;
    c.rem -= take;
    left -= take;
    slices.push({ credit: c, amount: take });
  }
  return slices;
}

function restoreRefundSlices(slices, penalty) {
  let remPen = penalty;
  for (let i = 0; i < slices.length; i++) {
    const sl = slices[i];
    const cut = sl.amount < remPen ? sl.amount : remPen;
    const ret = sl.amount - cut;
    remPen -= cut;
    sl.credit.rem += ret;
  }
}

function solve(input) {
  const wallet = createWalletState();
  let seq = 0;
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'GRANT') {
      wallet.credits.push({
        id: op.creditId,
        seq: ++seq,
        rem: op.amount,
        expiresAt: op.expiresAt,
      });
    } else if (op.type === 'BOOK') {
      const slices = drainUnexpiredCredits(wallet, op.now, op.fare);
      if (!slices) {
        results.push({ bookingId: op.bookingId, ok: false });
      } else {
        wallet.bookings.set(op.bookingId, { slices, refunded: false });
        results.push({ bookingId: op.bookingId, ok: true });
      }
    } else if (op.type === 'REFUND') {
      const bk = wallet.bookings.get(op.bookingId);
      if (!bk || bk.refunded) {
        results.push({ bookingId: op.bookingId, ok: false });
      } else {
        bk.refunded = true;
        restoreRefundSlices(bk.slices, op.penalty);
        results.push({ bookingId: op.bookingId, ok: true });
      }
    } else if (op.type === 'SPENDABLE') {
      let avail = 0;
      for (let j = 0; j < wallet.credits.length; j++) {
        const c = wallet.credits[j];
        if (c.expiresAt > op.now) avail += c.rem;
      }
      results.push({ spendable: avail });
    }
  }
  return { results };
}

function runTests(solve) {
  const basic = solve({
    ops: [
      { type: 'GRANT', creditId: 'c1', amount: 50, expiresAt: 10 },
      { type: 'BOOK', bookingId: 'b1', now: 5, fare: 30 },
      { type: 'SPENDABLE', now: 5 },
    ],
  });
  assert.deepStrictEqual(basic.results[1], { spendable: 20 });

  const edge = solve({
    ops: [
      { type: 'GRANT', creditId: 'c1', amount: 40, expiresAt: 10 },
      { type: 'GRANT', creditId: 'c2', amount: 40, expiresAt: 25 },
      { type: 'BOOK', bookingId: 'b1', now: 5, fare: 60 },
      { type: 'REFUND', bookingId: 'b1', now: 12, penalty: 15 },
      { type: 'SPENDABLE', now: 12 },
    ],
  });
  assert.deepStrictEqual(edge.results[2], { spendable: 65 });
}`;

const TASK_1 = makeAssayTask({
  id: 'airline-voucher-expiry-fifo-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a travel credit wallet with FEFO consumption and slice-level flight refunds.

Input shape: \`{ ops: Array<Op> }\` (non-decreasing \`now\`).

Rules:
1. \`{ type: "GRANT", creditId: string, amount: integer, expiresAt: integer }\`:
   - Adds a credit bucket with remaining balance \`amount\` valid strictly while \`now < expiresAt\` (at \`now >= expiresAt\`, the credit is expired and unspendable).
2. \`{ type: "BOOK", bookingId: string, now: integer, fare: integer }\`:
   - If total remaining balance across currently unexpired credits (\`now < expiresAt\`) is \`< fare\`, reject with zero balance changes and push \`{ bookingId, ok: false }\`.
   - Otherwise deduct \`fare\` across unexpired credits ordered by smallest \`expiresAt\`, breaking ties by earliest \`GRANT\` order, recording the exact slice \`(credit, amount)\` drawn from each credit in consumption order, and push \`{ bookingId, ok: true }\`.
3. \`{ type: "REFUND", bookingId: string, now: integer, penalty: integer }\`:
   - If \`bookingId\` is unknown or already refunded, push \`{ bookingId, ok: false }\`.
   - Otherwise walk the booking's recorded slices in original consumption order (earliest-expiring credit first): absorb \`penalty\` against those slices in order, and return any unpenalized remainder of each slice back to its originating credit bucket (keeping each credit's original \`expiresAt\` unchanged). Push \`{ bookingId, ok: true }\`.
4. \`{ type: "SPENDABLE", now: integer }\`:
   - Push \`{ spendable }\` equal to total remaining balance across credits satisfying \`now < expiresAt\`.

Return \`{ results }\`.`,
  submission: SUB_1,
  surgicalFixSubmission: SUB_1.replace('{ spendable: 65 }', '{ spendable: 40 }'),
  oracle(input) {
    const credits = [];
    const bookings = new Map();
    let seq = 0;
    const results = [];
    for (const op of input.ops) {
      if (op.type === 'GRANT') {
        credits.push({ id: op.creditId, seq: ++seq, rem: op.amount, expiresAt: op.expiresAt });
      } else if (op.type === 'BOOK') {
        const avail = credits
          .filter((c) => c.rem > 0 && op.now < c.expiresAt)
          .sort((a, b) => a.expiresAt - b.expiresAt || a.seq - b.seq);
        const sum = avail.reduce((s, c) => s + c.rem, 0);
        if (sum < op.fare) {
          results.push({ bookingId: op.bookingId, ok: false });
        } else {
          let rem = op.fare;
          const slices = [];
          for (const c of avail) {
            if (rem === 0) break;
            const t = Math.min(c.rem, rem);
            c.rem -= t;
            rem -= t;
            slices.push({ c, t });
          }
          bookings.set(op.bookingId, { slices, done: false });
          results.push({ bookingId: op.bookingId, ok: true });
        }
      } else if (op.type === 'REFUND') {
        const b = bookings.get(op.bookingId);
        if (!b || b.done) results.push({ bookingId: op.bookingId, ok: false });
        else {
          b.done = true;
          let pen = op.penalty;
          for (const sl of b.slices) {
            const cut = Math.min(sl.t, pen);
            pen -= cut;
            sl.c.rem += sl.t - cut;
          }
          results.push({ bookingId: op.bookingId, ok: true });
        }
      } else if (op.type === 'SPENDABLE') {
        const sp = credits.filter((c) => op.now < c.expiresAt).reduce((s, c) => s + c.rem, 0);
        results.push({ spendable: sp });
      }
    }
    return { results };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710001);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      let now = 0;
      let cid = 1;
      let bid = 1;
      const ops = [];
      for (let s = 0; s < 24; s++) {
        now += Math.floor(rng() * 5);
        const r = rng();
        if (r < 0.34) {
          ops.push({ type: 'GRANT', creditId: `c${cid++}`, amount: 15 + Math.floor(rng() * 50), expiresAt: now + 4 + Math.floor(rng() * 20) });
        } else if (r < 0.65) {
          ops.push({ type: 'BOOK', bookingId: `b${bid++}`, now, fare: 10 + Math.floor(rng() * 65) });
        } else if (r < 0.84) {
          const id = `b${1 + Math.floor(rng() * Math.max(1, bid - 1))}`;
          ops.push({ type: 'REFUND', bookingId: id, now, penalty: Math.floor(rng() * 35) });
        } else {
          ops.push({ type: 'SPENDABLE', now });
        }
      }
      vecs.push({ ops });
    }
    return vecs;
  },
});

// ============================================================================
// 2. consistent-hash-vnode-drain-assay
// ============================================================================
const SUB_2 = `function buildRingTable(ringSize) {
  return {
    ringSize,
    vnodes: [],
    nodes: new Map(),
    keys: [],
  };
}

function findClockwiseOwner(tbl, startHash, weight) {
  if (tbl.vnodes.length === 0) return null;
  let startIdx = 0;
  while (startIdx < tbl.vnodes.length && tbl.vnodes[startIdx].pos < startHash) {
    startIdx += 1;
  }
  if (startIdx === tbl.vnodes.length) startIdx = 0;
  const visited = new Set();
  for (let step = 0; step < tbl.vnodes.length; step++) {
    const vn = tbl.vnodes[(startIdx + step) % tbl.vnodes.length];
    if (visited.has(vn.nodeId)) continue;
    visited.add(vn.nodeId);
    const nd = tbl.nodes.get(vn.nodeId);
    if (!nd.draining && nd.used + weight <= nd.cap) {
      return nd;
    }
  }
  return null;
}

function migrateDrainingKeys(tbl, drainedId) {
  let moved = 0;
  for (let i = 0; i < tbl.keys.length; i++) {
    const k = tbl.keys[i];
    if (k.owner !== drainedId) continue;
    const oldNode = tbl.nodes.get(drainedId);
    oldNode.used -= k.weight;
    const target = findClockwiseOwner(tbl, k.hash, k.weight);
    if (target) {
      target.used += k.weight;
      k.owner = target.id;
      moved += 1;
    } else {
      k.owner = null;
    }
  }
  return moved;
}

function solve(input) {
  const tbl = buildRingTable(input.ringMod);
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'ADD_NODE') {
      tbl.nodes.set(op.nodeId, { id: op.nodeId, cap: op.cap, used: 0, draining: false });
      for (let j = 0; j < op.tokens.length; j++) {
        tbl.vnodes.push({ pos: op.tokens[j], nodeId: op.nodeId });
      }
      tbl.vnodes.sort((a, b) => a.pos - b.pos);
    } else if (op.type === 'PLACE_KEY') {
      const target = findClockwiseOwner(tbl, op.hash, op.weight);
      if (!target) {
        tbl.keys.push({ key: op.key, hash: op.hash, weight: op.weight, owner: null });
        results.push({ key: op.key, owner: null });
      } else {
        target.used += op.weight;
        tbl.keys.push({ key: op.key, hash: op.hash, weight: op.weight, owner: target.id });
        results.push({ key: op.key, owner: target.id });
      }
    } else if (op.type === 'DRAIN_NODE') {
      const nd = tbl.nodes.get(op.nodeId);
      nd.draining = true;
      const migrated = migrateDrainingKeys(tbl, op.nodeId);
      results.push({ nodeId: op.nodeId, migrated });
    }
  }

  const placements = {};
  for (let i = 0; i < tbl.keys.length; i++) {
    placements[tbl.keys[i].key] = tbl.keys[i].owner;
  }
  return { results, placements };
}

function runTests(solve) {
  const out = solve({
    ringMod: 100,
    ops: [
      { type: 'ADD_NODE', nodeId: 'N1', tokens: [20, 70], cap: 10 },
      { type: 'ADD_NODE', nodeId: 'N2', tokens: [50], cap: 10 },
      { type: 'ADD_NODE', nodeId: 'N3', tokens: [80], cap: 10 },
      { type: 'PLACE_KEY', key: 'kA', hash: 60, weight: 4 },
      { type: 'DRAIN_NODE', nodeId: 'N1' },
    ],
  });
  assert.strictEqual(out.results[0].owner, 'N1');
  assert.strictEqual(out.placements.kA, 'N2');
}`;

const TASK_2 = makeAssayTask({
  id: 'consistent-hash-vnode-drain-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a bounded-load consistent-hashing ring with virtual nodes and live node draining.

Input shape:
\`{ ringMod: integer, ops: Array<Op> }\` (all token positions and key hashes are integers in \`0 <= pos < ringMod\`; all tokens across all nodes are distinct).

Rules:
1. \`{ type: "ADD_NODE", nodeId: string, tokens: Array<integer>, cap: integer }\`:
   - Registers healthy non-draining node \`nodeId\` with capacity \`cap\`, \`used = 0\`, and virtual-node tokens \`tokens\` on the circular ring \`[0, ringMod)\`. (Adding a node does not rebalance already-placed keys.)
2. Clockwise placement rule for a key with \`(hash, weight)\`:
   - Walk virtual-node tokens clockwise starting from the smallest token \`pos >= hash\` (wrapping around to \`0\` if \`hash\` exceeds all tokens).
   - Visit each distinct \`nodeId\` at its first encountered token in that clockwise walk: select the first non-draining node satisfying \`used + weight <= cap\`. If no non-draining node has enough spare capacity, owner is \`null\`.
3. \`{ type: "PLACE_KEY", key: string, hash: integer, weight: integer }\` (distinct \`key\`s):
   - Assigns \`key\` using the clockwise placement rule from \`hash\`, adds \`weight\` to the chosen owner's \`used\` if non-null, and pushes \`{ key, owner }\`.
4. \`{ type: "DRAIN_NODE", nodeId: string }\`:
   - Marks \`nodeId\` as draining so it cannot accept keys.
   - Reassigns every key currently owned by \`nodeId\` in original \`PLACE_KEY\` order: releases \`weight\` from \`nodeId\` and places the key using the clockwise placement rule starting from that key's own \`hash\`. Counts \`migrated\` as keys successfully placed onto a new non-null owner, and pushes \`{ nodeId, migrated }\`.

Return \`{ results, placements }\` where \`placements\` maps every \`key\` to its final \`owner\` (\`string | null\`).`,
  submission: SUB_2,
  surgicalFixSubmission: SUB_2.replace("assert.strictEqual(out.placements.kA, 'N2');", "assert.strictEqual(out.placements.kA, 'N3');"),
  oracle(input) {
    const vnodes = [];
    const nodes = new Map();
    const keys = [];
    const results = [];

    const choose = (h, w) => {
      if (!vnodes.length) return null;
      let idx = vnodes.findIndex((v) => v.pos >= h);
      if (idx === -1) idx = 0;
      const seen = new Set();
      for (let s = 0; s < vnodes.length; s++) {
        const vn = vnodes[(idx + s) % vnodes.length];
        if (seen.has(vn.nodeId)) continue;
        seen.add(vn.nodeId);
        const nd = nodes.get(vn.nodeId);
        if (!nd.draining && nd.used + w <= nd.cap) return nd;
      }
      return null;
    };

    for (const op of input.ops) {
      if (op.type === 'ADD_NODE') {
        nodes.set(op.nodeId, { id: op.nodeId, cap: op.cap, used: 0, draining: false });
        for (const t of op.tokens) vnodes.push({ pos: t, nodeId: op.nodeId });
        vnodes.sort((a, b) => a.pos - b.pos);
      } else if (op.type === 'PLACE_KEY') {
        const nd = choose(op.hash, op.weight);
        if (nd) nd.used += op.weight;
        keys.push({ key: op.key, hash: op.hash, weight: op.weight, owner: nd ? nd.id : null });
        results.push({ key: op.key, owner: nd ? nd.id : null });
      } else if (op.type === 'DRAIN_NODE') {
        const nd = nodes.get(op.nodeId);
        nd.draining = true;
        let migrated = 0;
        for (const k of keys) {
          if (k.owner === op.nodeId) {
            nd.used -= k.weight;
            const next = choose(k.hash, k.weight);
            if (next) {
              next.used += k.weight;
              k.owner = next.id;
              migrated += 1;
            } else {
              k.owner = null;
            }
          }
        }
        results.push({ nodeId: op.nodeId, migrated });
      }
    }
    const placements = {};
    for (const k of keys) placements[k.key] = k.owner;
    return { results, placements };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710002);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      const usedTokens = new Set();
      const ops = [];
      for (let n = 1; n <= 4; n++) {
        const toks = [];
        while (toks.length < 3) {
          const p = Math.floor(rng() * 180);
          if (!usedTokens.has(p)) {
            usedTokens.add(p);
            toks.push(p);
          }
        }
        ops.push({ type: 'ADD_NODE', nodeId: `N${n}`, tokens: toks, cap: 8 + Math.floor(rng() * 12) });
      }
      const drained = new Set();
      for (let k = 1; k <= 14; k++) {
        ops.push({ type: 'PLACE_KEY', key: `k${k}`, hash: Math.floor(rng() * 180), weight: 1 + Math.floor(rng() * 6) });
        if (rng() < 0.22 && drained.size < 3) {
          const nid = `N${1 + Math.floor(rng() * 4)}`;
          if (!drained.has(nid)) {
            drained.add(nid);
            ops.push({ type: 'DRAIN_NODE', nodeId: nid });
          }
        }
      }
      vecs.push({ ringMod: 180, ops });
    }
    return vecs;
  },
});

// ============================================================================
// 3. sliding-auction-sniping-extension-assay
// ============================================================================
const SUB_3 = `function initAuctionState(cfg) {
  return {
    reserve: cfg.reservePrice,
    step: cfg.minIncrement,
    closeTs: cfg.baseCloseTs,
    windowSpan: cfg.snipeWindow,
    extendBy: cfg.snipeExtend,
    hardCapTs: cfg.maxCloseTs,
    leader: null,
    highBid: 0,
    extensions: 0,
  };
}

function checkBidEligibility(st, bid) {
  if (bid.ts >= st.closeTs) return 'CLOSED';
  if (st.leader === bid.bidder) return 'SELF_RAISE';
  const minReq = st.leader === null ? st.reserve : st.highBid + st.step;
  if (bid.amount < minReq) return 'TOO_LOW';
  return 'OK';
}

function acceptBidAndRatchetClose(st, bid) {
  st.leader = bid.bidder;
  st.highBid = bid.amount;
  if (st.closeTs - bid.ts <= st.windowSpan) {
    const nextClose = st.closeTs + st.extendBy;
    const bounded = nextClose < st.hardCapTs ? nextClose : st.hardCapTs;
    if (bounded > st.closeTs) {
      st.closeTs = bounded;
      st.extensions += 1;
    }
  }
}

function solve(input) {
  const st = initAuctionState(input);
  const log = [];
  for (let i = 0; i < input.bids.length; i++) {
    const b = input.bids[i];
    const code = checkBidEligibility(st, b);
    if (code !== 'OK') {
      log.push({ accepted: false, reason: code, closeTs: st.closeTs });
    } else {
      acceptBidAndRatchetClose(st, b);
      log.push({ accepted: true, highBid: st.highBid, closeTs: st.closeTs });
    }
  }
  return {
    log,
    winner: st.leader,
    winningBid: st.leader === null ? null : st.highBid,
    finalCloseTs: st.closeTs,
    extensions: st.extensions,
  };
}

function runTests(solve) {
  const r = solve({
    reservePrice: 50,
    minIncrement: 10,
    baseCloseTs: 100,
    snipeWindow: 15,
    snipeExtend: 20,
    maxCloseTs: 150,
    bids: [
      { bidder: 'u1', amount: 50, ts: 40 },
      { bidder: 'u2', amount: 65, ts: 90 },
      { bidder: 'u1', amount: 80, ts: 108 },
    ],
  });
  assert.strictEqual(r.winner, 'u1');
  assert.strictEqual(r.winningBid, 80);
  assert.strictEqual(r.finalCloseTs, 128);
}`;

const TASK_3 = makeAssayTask({
  id: 'sliding-auction-sniping-extension-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for an English auction with anti-sniping deadline extensions.

Input shape:
\`{ reservePrice: integer, minIncrement: integer, baseCloseTs: integer, snipeWindow: integer, snipeExtend: integer, maxCloseTs: integer, bids: Array<{ bidder: string, amount: integer, ts: integer }> }\`
(\`bids\` sorted by non-decreasing \`ts\`, \`baseCloseTs <= maxCloseTs\`).

Rules:
1. Current deadline \`closeTs\` starts at \`baseCloseTs\`, \`leader = null\`, \`extensions = 0\`.
2. For each bid \`{ bidder, amount, ts }\`:
   - If \`ts >= closeTs\`, reject with \`{ accepted: false, reason: "CLOSED", closeTs }\`.
   - Else if \`bidder === leader\`, reject with \`{ accepted: false, reason: "SELF_RAISE", closeTs }\`.
   - Else let \`required = (leader === null) ? reservePrice : (highBid + minIncrement)\`. If \`amount < required\`, reject with \`{ accepted: false, reason: "TOO_LOW", closeTs }\`.
   - Otherwise accept the bid: set \`leader = bidder\`, \`highBid = amount\`. If the bid arrived inside the anti-sniping window \`closeTs - ts <= snipeWindow\`, compute \`candidateClose = Math.min(maxCloseTs, closeTs + snipeExtend)\`; if \`candidateClose > closeTs\`, set \`closeTs = candidateClose\` and increment \`extensions += 1\`. Push \`{ accepted: true, highBid, closeTs }\`.

Return \`{ log, winner: leader, winningBid: leader === null ? null : highBid, finalCloseTs: closeTs, extensions }\`.`,
  submission: SUB_3,
  surgicalFixSubmission: SUB_3.replace('assert.strictEqual(r.finalCloseTs, 128);', 'assert.strictEqual(r.finalCloseTs, 140);'),
  oracle(input) {
    let closeTs = input.baseCloseTs;
    let leader = null;
    let highBid = 0;
    let extensions = 0;
    const log = [];
    for (const b of input.bids) {
      if (b.ts >= closeTs) {
        log.push({ accepted: false, reason: 'CLOSED', closeTs });
      } else if (b.bidder === leader) {
        log.push({ accepted: false, reason: 'SELF_RAISE', closeTs });
      } else {
        const req = leader === null ? input.reservePrice : highBid + input.minIncrement;
        if (b.amount < req) {
          log.push({ accepted: false, reason: 'TOO_LOW', closeTs });
        } else {
          leader = b.bidder;
          highBid = b.amount;
          if (closeTs - b.ts <= input.snipeWindow) {
            const next = Math.min(input.maxCloseTs, closeTs + input.snipeExtend);
            if (next > closeTs) {
              closeTs = next;
              extensions += 1;
            }
          }
          log.push({ accepted: true, highBid, closeTs });
        }
      }
    }
    return { log, winner: leader, winningBid: leader === null ? null : highBid, finalCloseTs: closeTs, extensions };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710003);
    const vecs = [];
    const users = ['u1', 'u2', 'u3', 'u4'];
    for (let t = 0; t < 180; t++) {
      let ts = 0;
      let amt = 30;
      const bids = [];
      for (let s = 0; s < 20; s++) {
        ts += Math.floor(rng() * 14);
        if (rng() < 0.7) amt += Math.floor(rng() * 15);
        bids.push({ bidder: users[Math.floor(rng() * users.length)], amount: amt, ts });
      }
      vecs.push({
        reservePrice: 40,
        minIncrement: 8,
        baseCloseTs: 80,
        snipeWindow: 15,
        snipeExtend: 18,
        maxCloseTs: 140,
        bids,
      });
    }
    return vecs;
  },
});

// ============================================================================
// 4. hierarchical-cgroup-burst-swap-assay
// ============================================================================
const SUB_4 = `function createMemoryNode(ramCap, swapCap) {
  return {
    ramCap,
    swapCap,
    ramUsed: 0,
    swapUsed: 0,
    procs: new Map(),
  };
}

function rankKillCandidates(node, skipPid) {
  const list = [];
  for (const p of node.procs.values()) {
    if (p.pid !== skipPid) list.push(p);
  }
  list.sort(
    (a, b) =>
      b.oomScore - a.oomScore ||
      b.ram + b.swap - (a.ram + a.swap) ||
      (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0),
  );
  return list;
}

function canSatisfyAfterOom(node, cands, bytes, allowSwap) {
  let freeRam = node.ramCap - node.ramUsed;
  let freeSwap = node.swapCap - node.swapUsed;
  for (let i = 0; i < cands.length; i++) {
    freeRam += cands[i].ram;
    freeSwap += cands[i].swap;
  }
  const usable = allowSwap ? freeRam + freeSwap : freeRam;
  return usable >= bytes;
}

function placeAllocation(node, proc, bytes, allowSwap) {
  const freeRam = node.ramCap - node.ramUsed;
  const inRam = bytes < freeRam ? bytes : freeRam;
  const inSwap = bytes - inRam;
  node.ramUsed += inRam;
  node.swapUsed += inSwap;
  proc.ram += inRam;
  proc.swap += inSwap;
  if (!allowSwap && inSwap > 0) throw new Error('Swap disallowed');
}

function solve(input) {
  const node = createMemoryNode(input.ramCap, input.swapCap);
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'SPAWN') {
      node.procs.set(op.pid, { pid: op.pid, oomScore: op.oomScore, ram: 0, swap: 0 });
    } else if (op.type === 'EXIT') {
      const p = node.procs.get(op.pid);
      if (p) {
        node.ramUsed -= p.ram;
        node.swapUsed -= p.swap;
        node.procs.delete(op.pid);
      }
    } else if (op.type === 'ALLOC') {
      const p = node.procs.get(op.pid);
      if (!p) {
        results.push({ pid: op.pid, ok: false, killed: [] });
        continue;
      }
      const cands = rankKillCandidates(node, op.pid);
      if (!canSatisfyAfterOom(node, cands, op.bytes, op.allowSwap)) {
        results.push({ pid: op.pid, ok: false, killed: [] });
        continue;
      }
      const killed = [];
      let idx = 0;
      while (true) {
        const freeRam = node.ramCap - node.ramUsed;
        const freeSwap = node.swapCap - node.swapUsed;
        const avail = op.allowSwap ? freeRam + freeSwap : freeRam;
        if (avail >= op.bytes) break;
        const vic = cands[idx++];
        node.ramUsed -= vic.ram;
        node.swapUsed -= vic.swap;
        node.procs.delete(vic.pid);
        killed.push(vic.pid);
      }
      placeAllocation(node, p, op.bytes, op.allowSwap);
      results.push({ pid: op.pid, ok: true, killed });
    }
  }

  return {
    results,
    ramUsed: node.ramUsed,
    swapUsed: node.swapUsed,
    alivePids: Array.from(node.procs.keys()).sort(),
  };
}

function runTests(solve) {
  const r = solve({
    ramCap: 10,
    swapCap: 10,
    ops: [
      { type: 'SPAWN', pid: 'p1', oomScore: 50 },
      { type: 'ALLOC', pid: 'p1', bytes: 14, allowSwap: true },
      { type: 'SPAWN', pid: 'p2', oomScore: 10 },
      { type: 'ALLOC', pid: 'p2', bytes: 12, allowSwap: false },
    ],
  });
  assert.strictEqual(r.results[0].ok, true);
  assert.strictEqual(r.results[1].ok, true);
  assert.deepStrictEqual(r.results[1].killed, ['p1']);
}`;

const TASK_4 = makeAssayTask({
  id: 'hierarchical-cgroup-burst-swap-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a cgroup RAM + swap memory manager with atomic OOM eviction.

Input shape:
\`{ ramCap: integer, swapCap: integer, ops: Array<Op> }\`.

Rules:
1. \`{ type: "SPAWN", pid: string, oomScore: integer }\`: registers live process \`pid\` holding \`0\` RAM and \`0\` swap.
2. \`{ type: "EXIT", pid: string }\`: if \`pid\` is live, releases its RAM and swap and removes it.
3. \`{ type: "ALLOC", pid: string, bytes: integer, allowSwap: boolean }\`:
   - If \`pid\` is not live, push \`{ pid, ok: false, killed: [] }\`.
   - When \`allowSwap === false\`, the allocation can use **only** free RAM (\`ramCap - ramUsed\`); when \`allowSwap === true\`, it fills free RAM first and spills any remainder into free swap (\`swapCap - swapUsed\`).
   - If current free capacity cannot satisfy \`bytes\`, evaluate OOM eviction across live processes other than \`pid\`, ordered by:
     (a) highest \`oomScore\` first,
     (b) largest total footprint \`(ram + swap)\` first,
     (c) lexicographically smallest \`pid\` first.
   - Atomic feasibility check: if even evicting all other live processes would not yield enough usable capacity (\`freeRam >= bytes\` when \`!allowSwap\`, or \`freeRam + freeSwap >= bytes\` when \`allowSwap\`), reject atomically with zero processes killed and push \`{ pid, ok: false, killed: [] }\`.
   - Otherwise kill other processes one by one in the order above just until usable capacity \`>= bytes\`, place \`bytes\` (RAM first, then swap if \`allowSwap\`), and push \`{ pid, ok: true, killed }\`.

Return \`{ results, ramUsed, swapUsed, alivePids }\` (\`alivePids\` sorted lexicographically).`,
  submission: SUB_4,
  surgicalFixSubmission: SUB_4.replace(
    "  assert.strictEqual(r.results[1].ok, true);\n  assert.deepStrictEqual(r.results[1].killed, ['p1']);",
    '  assert.strictEqual(r.results[1].ok, false);\n  assert.deepStrictEqual(r.results[1].killed, []);',
  ),
  oracle(input) {
    let ramUsed = 0;
    let swapUsed = 0;
    const procs = new Map();
    const results = [];
    for (const op of input.ops) {
      if (op.type === 'SPAWN') {
        procs.set(op.pid, { pid: op.pid, oomScore: op.oomScore, ram: 0, swap: 0 });
      } else if (op.type === 'EXIT') {
        const p = procs.get(op.pid);
        if (p) {
          ramUsed -= p.ram;
          swapUsed -= p.swap;
          procs.delete(op.pid);
        }
      } else if (op.type === 'ALLOC') {
        const p = procs.get(op.pid);
        if (!p) {
          results.push({ pid: op.pid, ok: false, killed: [] });
          continue;
        }
        const cands = [...procs.values()]
          .filter((x) => x.pid !== op.pid)
          .sort(
            (a, b) =>
              b.oomScore - a.oomScore ||
              b.ram + b.swap - (a.ram + a.swap) ||
              (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0),
          );
        const maxRam = input.ramCap - ramUsed + cands.reduce((s, x) => s + x.ram, 0);
        const maxSwap = input.swapCap - swapUsed + cands.reduce((s, x) => s + x.swap, 0);
        const maxUsable = op.allowSwap ? maxRam + maxSwap : maxRam;
        if (maxUsable < op.bytes) {
          results.push({ pid: op.pid, ok: false, killed: [] });
          continue;
        }
        const killed = [];
        for (const vic of cands) {
          const curAvail = op.allowSwap
            ? input.ramCap - ramUsed + (input.swapCap - swapUsed)
            : input.ramCap - ramUsed;
          if (curAvail >= op.bytes) break;
          ramUsed -= vic.ram;
          swapUsed -= vic.swap;
          procs.delete(vic.pid);
          killed.push(vic.pid);
        }
        const inRam = Math.min(op.bytes, input.ramCap - ramUsed);
        const inSwap = op.bytes - inRam;
        ramUsed += inRam;
        swapUsed += inSwap;
        p.ram += inRam;
        p.swap += inSwap;
        results.push({ pid: op.pid, ok: true, killed });
      }
    }
    return { results, ramUsed, swapUsed, alivePids: [...procs.keys()].sort() };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710004);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      const ops = [];
      let pid = 1;
      for (let s = 0; s < 22; s++) {
        const r = rng();
        if (pid === 1 || r < 0.35) {
          ops.push({ type: 'SPAWN', pid: `p${pid++}`, oomScore: 1 + Math.floor(rng() * 100) });
        } else if (r < 0.85) {
          const who = `p${1 + Math.floor(rng() * (pid - 1))}`;
          ops.push({ type: 'ALLOC', pid: who, bytes: 1 + Math.floor(rng() * 16), allowSwap: rng() < 0.5 });
        } else {
          const who = `p${1 + Math.floor(rng() * (pid - 1))}`;
          ops.push({ type: 'EXIT', pid: who });
        }
      }
      vecs.push({ ramCap: 12, swapCap: 10, ops });
    }
    return vecs;
  },
});

// ============================================================================
// 5. tiered-royalty-recoupment-advance-assay
// ============================================================================
const SUB_5 = `function createReserveSchedule(lag) {
  return {
    lag,
    maturingAt: new Map(),
  };
}

function scheduleHoldback(sched, quarterIdx, heldAmount) {
  const dueQ = quarterIdx + sched.lag;
  sched.maturingAt.set(dueQ, (sched.maturingAt.get(dueQ) || 0) + heldAmount);
}

function releaseMaturingReserve(sched, quarterIdx) {
  const amt = sched.maturingAt.get(quarterIdx) || 0;
  sched.maturingAt.delete(quarterIdx);
  return amt;
}

function solve(input) {
  const sched = createReserveSchedule(input.releaseLagQuarters);
  let unrecouped = input.advance;
  const statements = [];

  for (let q = 0; q < input.quartersSales.length; q++) {
    const gross = Math.floor((input.quartersSales[q] * input.royaltyPct) / 100);
    const held = Math.floor((gross * input.holdbackPct) / 100);
    scheduleHoldback(sched, q, held);
    const released = releaseMaturingReserve(sched, q);
    const distributable = gross - held + released;
    const recouped = unrecouped < distributable ? unrecouped : distributable;
    unrecouped -= recouped;
    const cashPayout = distributable - recouped;
    statements.push({ quarter: q, gross, held, released, recouped, cashPayout, unrecouped });
  }

  let pendingReserves = 0;
  for (const v of sched.maturingAt.values()) pendingReserves += v;
  return { statements, finalUnrecouped: unrecouped, pendingReserves };
}

function runTests(solve) {
  const r = solve({
    advance: 50,
    royaltyPct: 20,
    holdbackPct: 25,
    releaseLagQuarters: 2,
    quartersSales: [200, 100, 0],
  });
  assert.strictEqual(r.statements[0].gross, 40);
  assert.strictEqual(r.statements[0].held, 10);
  assert.strictEqual(r.statements[2].released, 10);
  assert.strictEqual(r.statements[2].cashPayout, 10);
}`;

const TASK_5 = makeAssayTask({
  id: 'tiered-royalty-recoupment-advance-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a publishing royalty advance-recoupment and return-reserve accounting engine.

Input shape:
\`{ advance: integer, royaltyPct: integer, holdbackPct: integer, releaseLagQuarters: integer, quartersSales: Array<integer> }\`
(\`releaseLagQuarters >= 1\`, \`0 <= holdbackPct <= 50\`).

Rules for each quarter \`q = 0 .. quartersSales.length - 1\`:
1. \`gross = Math.floor((quartersSales[q] * royaltyPct) / 100)\`.
2. Return-reserve holdback: withhold \`held = Math.floor((gross * holdbackPct) / 100)\` into a reserve bucket maturing in quarter \`q + releaseLagQuarters\`.
3. Reserve release: \`released\` is the reserve bucket maturing in quarter \`q\` (\`0\` if none).
4. Recoupment & payout: net payable pool for quarter \`q\` is \`distributable = (gross - held) + released\`. Apply \`recouped = Math.min(unrecouped, distributable)\` against remaining \`unrecouped\` advance balance (\`unrecouped -= recouped\`), and pay \`cashPayout = distributable - recouped\`.
5. Record \`{ quarter: q, gross, held, released, recouped, cashPayout, unrecouped }\`.

Return \`{ statements, finalUnrecouped, pendingReserves }\` where \`pendingReserves\` sums all unreleased reserve buckets maturing after the last simulated quarter.`,
  submission: SUB_5,
  surgicalFixSubmission: SUB_5.replace(
    'assert.strictEqual(r.statements[2].cashPayout, 10);',
    'assert.strictEqual(r.statements[2].cashPayout, 5);',
  ),
  oracle(input) {
    let unrecouped = input.advance;
    const buckets = new Map();
    const statements = [];
    for (let q = 0; q < input.quartersSales.length; q++) {
      const gross = Math.floor((input.quartersSales[q] * input.royaltyPct) / 100);
      const held = Math.floor((gross * input.holdbackPct) / 100);
      buckets.set(q + input.releaseLagQuarters, (buckets.get(q + input.releaseLagQuarters) || 0) + held);
      const released = buckets.get(q) || 0;
      buckets.delete(q);
      const dist = gross - held + released;
      const recouped = Math.min(unrecouped, dist);
      unrecouped -= recouped;
      statements.push({ quarter: q, gross, held, released, recouped, cashPayout: dist - recouped, unrecouped });
    }
    let pendingReserves = 0;
    for (const v of buckets.values()) pendingReserves += v;
    return { statements, finalUnrecouped: unrecouped, pendingReserves };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710005);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      const n = 4 + Math.floor(rng() * 7);
      const quartersSales = Array.from({ length: n }, () => Math.floor(rng() * 400));
      vecs.push({
        advance: 20 + Math.floor(rng() * 140),
        royaltyPct: 10 + Math.floor(rng() * 20),
        holdbackPct: [10, 20, 25, 30][Math.floor(rng() * 4)],
        releaseLagQuarters: 1 + Math.floor(rng() * 3),
        quartersSales,
      });
    }
    return vecs;
  },
});

// ============================================================================
// 6. canary-rollout-error-budget-assay
// ============================================================================
const SUB_6 = `function initCanary(cfg) {
  return {
    stages: cfg.stages,
    minReqs: cfg.minStageRequests,
    maxErrPct: cfg.maxErrorPct,
    maxRollbacks: cfg.maxConsecutiveRollbacks,
    idx: 0,
    accReqs: 0,
    accErrs: 0,
    rbStreak: 0,
    halted: false,
  };
}

function isBreach(reqs, errs, maxPct) {
  return reqs > 0 && errs * 100 > maxPct * reqs;
}

function stepWindow(st, win) {
  if (st.halted) {
    return { halted: true, trafficPct: 0, rollbackStreak: st.rbStreak };
  }
  if (isBreach(win.reqs, win.errs, st.maxErrPct)) {
    st.accReqs = 0;
    st.accErrs = 0;
    st.rbStreak += 1;
    if (st.rbStreak > st.maxRollbacks) {
      st.halted = true;
      return { halted: true, trafficPct: 0, rollbackStreak: st.rbStreak };
    }
    if (st.idx > 0) st.idx -= 1;
    return { halted: false, trafficPct: st.stages[st.idx], rollbackStreak: st.rbStreak };
  }

  st.accReqs += win.reqs;
  st.accErrs += win.errs;
  if (st.accReqs >= st.minReqs) {
    if (isBreach(st.accReqs, st.accErrs, st.maxErrPct)) {
      st.accReqs = 0;
      st.accErrs = 0;
      st.rbStreak += 1;
      if (st.rbStreak > st.maxRollbacks) {
        st.halted = true;
        return { halted: true, trafficPct: 0, rollbackStreak: st.rbStreak };
      }
      if (st.idx > 0) st.idx -= 1;
    } else {
      st.rbStreak = 0;
      if (st.idx < st.stages.length - 1) {
        st.idx += 1;
      }
      st.accReqs = 0;
      st.accErrs = 0;
    }
  }
  return { halted: false, trafficPct: st.stages[st.idx], rollbackStreak: st.rbStreak };
}

function solve(input) {
  const st = initCanary(input);
  const history = [];
  for (let i = 0; i < input.windows.length; i++) {
    history.push(stepWindow(st, input.windows[i]));
  }
  return {
    history,
    finalTrafficPct: st.halted ? 0 : st.stages[st.idx],
    halted: st.halted,
  };
}

function runTests(solve) {
  const r = solve({
    stages: [10, 50, 100],
    minStageRequests: 100,
    maxErrorPct: 5,
    maxConsecutiveRollbacks: 1,
    windows: [
      { reqs: 100, errs: 2 },
      { reqs: 40, errs: 4 },
      { reqs: 30, errs: 0 },
      { reqs: 40, errs: 4 },
    ],
  });
  assert.strictEqual(r.history[0].trafficPct, 50);
  assert.strictEqual(r.halted, false);
  assert.strictEqual(r.finalTrafficPct, 10);
}`;

const TASK_6 = makeAssayTask({
  id: 'canary-rollout-error-budget-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a progressive canary rollout controller with consecutive-rollback circuit breaking.

Input shape:
\`{ stages: Array<integer>, minStageRequests: integer, maxErrorPct: integer, maxConsecutiveRollbacks: integer, windows: Array<{ reqs: integer, errs: integer }> }\`
(\`stages\` non-empty ascending traffic percentages; controller starts at \`stageIdx = 0\`, \`accReqs = 0\`, \`accErrs = 0\`, \`rollbackStreak = 0\`, \`halted = false\`).

Rules for each telemetry window \`{ reqs, errs }\`:
1. If already \`halted\`, state never changes; push \`{ halted: true, trafficPct: 0, rollbackStreak }\`.
2. Immediate window breach: if \`reqs > 0 && errs * 100 > maxErrorPct * reqs\`:
   - Reset \`accReqs = 0, accErrs = 0\`, increment \`rollbackStreak += 1\`.
   - If \`rollbackStreak > maxConsecutiveRollbacks\`, set \`halted = true\` and push \`{ halted: true, trafficPct: 0, rollbackStreak }\`.
   - Otherwise step back \`stageIdx = Math.max(0, stageIdx - 1)\` and push \`{ halted: false, trafficPct: stages[stageIdx], rollbackStreak }\`.
3. Non-breaching window (\`errs * 100 <= maxErrorPct * reqs\`):
   - Accumulate \`accReqs += reqs\` and \`accErrs += errs\`. (Note: \`rollbackStreak\` is NOT cleared merely by a partial clean window before reaching \`minStageRequests\`!)
   - Once \`accReqs >= minStageRequests\`:
     - Since each contributing window satisfied \`errs * 100 <= maxErrorPct * reqs\`, cumulative \`accErrs * 100 <= maxErrorPct * accReqs\` holds: clear \`rollbackStreak = 0\`, advance \`stageIdx = Math.min(stages.length - 1, stageIdx + 1)\`, and reset \`accReqs = 0, accErrs = 0\`.
   - Push \`{ halted: false, trafficPct: stages[stageIdx], rollbackStreak }\`.

Return \`{ history, finalTrafficPct, halted }\`.`,
  submission: SUB_6,
  surgicalFixSubmission: SUB_6.replace(
    '  assert.strictEqual(r.halted, false);\n  assert.strictEqual(r.finalTrafficPct, 10);',
    '  assert.strictEqual(r.halted, true);\n  assert.strictEqual(r.finalTrafficPct, 0);',
  ),
  oracle(input) {
    let idx = 0;
    let accR = 0;
    let accE = 0;
    let rb = 0;
    let halted = false;
    const history = [];
    for (const w of input.windows) {
      if (halted) {
        history.push({ halted: true, trafficPct: 0, rollbackStreak: rb });
        continue;
      }
      if (w.reqs > 0 && w.errs * 100 > input.maxErrorPct * w.reqs) {
        accR = 0;
        accE = 0;
        rb += 1;
        if (rb > input.maxConsecutiveRollbacks) {
          halted = true;
          history.push({ halted: true, trafficPct: 0, rollbackStreak: rb });
        } else {
          idx = Math.max(0, idx - 1);
          history.push({ halted: false, trafficPct: input.stages[idx], rollbackStreak: rb });
        }
      } else {
        accR += w.reqs;
        accE += w.errs;
        if (accR >= input.minStageRequests) {
          rb = 0;
          idx = Math.min(input.stages.length - 1, idx + 1);
          accR = 0;
          accE = 0;
        }
        history.push({ halted: false, trafficPct: input.stages[idx], rollbackStreak: rb });
      }
    }
    return { history, finalTrafficPct: halted ? 0 : input.stages[idx], halted };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710006);
    const vecs = [];
    for (let t = 0; t < 180; t++) {
      const windows = [];
      for (let s = 0; s < 20; s++) {
        const reqs = 20 + Math.floor(rng() * 90);
        const errs = rng() < 0.28 ? Math.floor(reqs * 0.1) + 1 : Math.floor(rng() * 3);
        windows.push({ reqs, errs });
      }
      vecs.push({
        stages: [5, 25, 50, 100],
        minStageRequests: 100,
        maxErrorPct: 5,
        maxConsecutiveRollbacks: 1 + Math.floor(rng() * 2),
        windows,
      });
    }
    return vecs;
  },
});

// ============================================================================
// 7. warehouse-fefo-quarantine-pick-assay
// ============================================================================
const SUB_7 = `function createInventoryStore() {
  return {
    byId: new Map(),
    bySku: new Map(),
  };
}

function selectFefoLots(store, sku, minExpDay) {
  const bucket = store.bySku.get(sku);
  if (!bucket) return [];
  const out = [];
  for (let i = 0; i < bucket.length; i++) {
    const lot = bucket[i];
    if (!lot.quarantined && lot.qty > 0 && lot.expDay >= minExpDay) {
      out.push(lot);
    }
  }
  out.sort((a, b) => a.expDay - b.expDay || (a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0));
  return out;
}

function executeAtomicPick(cands, wantQty) {
  let avail = 0;
  for (let i = 0; i < cands.length; i++) avail += cands[i].qty;
  if (avail < wantQty) return null;
  let rem = wantQty;
  const picks = [];
  for (let i = 0; i < cands.length && rem > 0; i++) {
    const lot = cands[i];
    const take = lot.qty < rem ? lot.qty : rem;
    lot.qty -= take;
    rem -= take;
    picks.push({ lotId: lot.lotId, qty: take });
  }
  return picks;
}

function solve(input) {
  const store = createInventoryStore();
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'RECEIVE') {
      const lot = {
        lotId: op.lotId,
        sku: op.sku,
        qty: op.qty,
        expDay: op.expDay,
        quarantined: false,
      };
      store.byId.set(op.lotId, lot);
      if (!store.bySku.has(op.sku)) store.bySku.set(op.sku, []);
      store.bySku.get(op.sku).push(lot);
    } else if (op.type === 'SET_QUARANTINE') {
      const lot = store.byId.get(op.lotId);
      if (lot) lot.quarantined = op.quarantined;
    } else if (op.type === 'PICK') {
      const cands = selectFefoLots(store, op.sku, op.today + op.minShelfDays);
      const picks = executeAtomicPick(cands, op.qty);
      if (!picks) results.push({ ok: false, picks: [] });
      else results.push({ ok: true, picks });
    }
  }

  let remainingUnits = 0;
  for (const lot of store.byId.values()) remainingUnits += lot.qty;
  return { results, remainingUnits };
}

function runTests(solve) {
  const r = solve({
    ops: [
      { type: 'RECEIVE', lotId: 'L1', sku: 'VAX', qty: 10, expDay: 20 },
      { type: 'RECEIVE', lotId: 'L2', sku: 'VAX', qty: 10, expDay: 30 },
      { type: 'PICK', sku: 'VAX', today: 15, qty: 12, minShelfDays: 5 },
    ],
  });
  assert.strictEqual(r.results[0].ok, false);
  assert.strictEqual(r.remainingUnits, 20);
}`;

const TASK_7 = makeAssayTask({
  id: 'warehouse-fefo-quarantine-pick-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for a warehouse FEFO (First-Expired, First-Out) batch picker with quarantine holds and minimum shelf-life requirements.

Input shape: \`{ ops: Array<Op> }\`.

Rules:
1. \`{ type: "RECEIVE", lotId: string, sku: string, qty: integer, expDay: integer }\` (distinct \`lotId\`s):
   - Stores an unquarantined lot of \`sku\` with \`qty\` units expiring on \`expDay\`.
2. \`{ type: "SET_QUARANTINE", lotId: string, quarantined: boolean }\`:
   - Sets quarantine status on \`lotId\` if it exists.
3. \`{ type: "PICK", sku: string, today: integer, qty: integer, minShelfDays: integer }\`:
   - Eligible lots are lots of \`sku\` with \`!quarantined\`, \`lot.qty > 0\`, and remaining shelf life \`lot.expDay - today >= minShelfDays\`.
   - If total \`qty\` across eligible lots is \`< qty\`, reject atomically with zero inventory deductions and push \`{ ok: false, picks: [] }\`.
   - Otherwise drain \`qty\` across eligible lots ordered by smallest \`expDay\`, breaking ties by lexicographically smallest \`lotId\`, and push \`{ ok: true, picks: Array<{ lotId, qty }> }\`.

Return \`{ results, remainingUnits }\` where \`remainingUnits\` sums remaining \`qty\` across all lots (including quarantined lots).`,
  submission: SUB_7,
  surgicalFixSubmission: SUB_7.replace(
    '  assert.strictEqual(r.results[0].ok, false);\n  assert.strictEqual(r.remainingUnits, 20);',
    "  assert.strictEqual(r.results[0].ok, true);\n  assert.deepStrictEqual(r.results[0].picks, [{ lotId: 'L1', qty: 10 }, { lotId: 'L2', qty: 2 }]);\n  assert.strictEqual(r.remainingUnits, 8);",
  ),
  oracle(input) {
    const lots = new Map();
    const results = [];
    for (const op of input.ops) {
      if (op.type === 'RECEIVE') {
        lots.set(op.lotId, { lotId: op.lotId, sku: op.sku, qty: op.qty, expDay: op.expDay, q: false });
      } else if (op.type === 'SET_QUARANTINE') {
        if (lots.has(op.lotId)) lots.get(op.lotId).q = op.quarantined;
      } else if (op.type === 'PICK') {
        const elig = [...lots.values()]
          .filter((l) => l.sku === op.sku && !l.q && l.qty > 0 && l.expDay - op.today >= op.minShelfDays)
          .sort((a, b) => a.expDay - b.expDay || (a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0));
        const avail = elig.reduce((s, l) => s + l.qty, 0);
        if (avail < op.qty) {
          results.push({ ok: false, picks: [] });
        } else {
          let rem = op.qty;
          const picks = [];
          for (const l of elig) {
            if (rem === 0) break;
            const t = Math.min(l.qty, rem);
            l.qty -= t;
            rem -= t;
            picks.push({ lotId: l.lotId, qty: t });
          }
          results.push({ ok: true, picks });
        }
      }
    }
    let remainingUnits = 0;
    for (const l of lots.values()) remainingUnits += l.qty;
    return { results, remainingUnits };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710007);
    const vecs = [];
    const skus = ['S1', 'S2'];
    for (let t = 0; t < 180; t++) {
      let lid = 1;
      const ops = [];
      for (let s = 0; s < 24; s++) {
        const r = rng();
        if (lid <= 2 || r < 0.42) {
          ops.push({
            type: 'RECEIVE',
            lotId: `L${lid++}`,
            sku: skus[Math.floor(rng() * skus.length)],
            qty: 3 + Math.floor(rng() * 14),
            expDay: 10 + Math.floor(rng() * 30),
          });
        } else if (r < 0.62) {
          const who = `L${1 + Math.floor(rng() * (lid - 1))}`;
          ops.push({ type: 'SET_QUARANTINE', lotId: who, quarantined: rng() < 0.5 });
        } else {
          ops.push({
            type: 'PICK',
            sku: skus[Math.floor(rng() * skus.length)],
            today: 5 + Math.floor(rng() * 18),
            qty: 2 + Math.floor(rng() * 16),
            minShelfDays: 2 + Math.floor(rng() * 8),
          });
        }
      }
      vecs.push({ ops });
    }
    return vecs;
  },
});

// ============================================================================
// 8. streaming-dedup-watermark-window-assay
// ============================================================================
const SUB_8 = `function createStreamGate(allowedLateness, dedupSpan) {
  return {
    allowedLateness,
    dedupSpan,
    maxSeen: null,
    lastAcceptedTs: new Map(),
    accepted: 0,
    late: 0,
    duplicates: 0,
  };
}

function currentWatermark(gate) {
  return gate.maxSeen === null ? Number.NEGATIVE_INFINITY : gate.maxSeen - gate.allowedLateness;
}

function processStreamEvent(gate, ev) {
  if (ev.ts < currentWatermark(gate)) {
    gate.late += 1;
    return 'LATE';
  }
  if (gate.maxSeen === null || ev.ts > gate.maxSeen) {
    gate.maxSeen = ev.ts;
  }
  if (gate.lastAcceptedTs.has(ev.id)) {
    const anchor = gate.lastAcceptedTs.get(ev.id);
    if (Math.abs(ev.ts - anchor) <= gate.dedupSpan) {
      gate.duplicates += 1;
      return 'DUPLICATE';
    }
  }
  gate.lastAcceptedTs.set(ev.id, ev.ts);
  gate.accepted += 1;
  return 'ACCEPTED';
}

function solve(input) {
  const gate = createStreamGate(input.allowedLateness, input.dedupSpan);
  const outcomes = new Array(input.events.length);
  for (let i = 0; i < input.events.length; i++) {
    outcomes[i] = processStreamEvent(gate, input.events[i]);
  }
  return {
    outcomes,
    accepted: gate.accepted,
    duplicates: gate.duplicates,
    late: gate.late,
  };
}

function runTests(solve) {
  const r = solve({
    allowedLateness: 5,
    dedupSpan: 10,
    events: [
      { id: 'k1', ts: 10 },
      { id: 'k1', ts: 18 },
      { id: 'k1', ts: 25 },
    ],
  });
  assert.strictEqual(r.outcomes[0], 'ACCEPTED');
  assert.strictEqual(r.outcomes[1], 'DUPLICATE');
  assert.strictEqual(r.outcomes[2], 'DUPLICATE');
}`;

const TASK_8 = makeAssayTask({
  id: 'streaming-dedup-watermark-window-assay',
  spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` for an out-of-order event stream watermark filter and anchor-based deduplicator.

Input shape:
\`{ allowedLateness: integer, dedupSpan: integer, events: Array<{ id: string, ts: integer }> }\`
(\`allowedLateness >= 0\`, \`dedupSpan >= 0\`).

Rules:
1. \`maxSeen\` starts at \`null\`. Current watermark before inspecting an event is \`-Infinity\` when \`maxSeen === null\`, else \`maxSeen - allowedLateness\`.
2. For each incoming event \`{ id, ts }\`:
   - **Watermark check**: if \`ts < watermark\`, classify as \`"LATE"\` (late events do NOT update \`maxSeen\` and do NOT update deduplication state).
   - Otherwise update \`maxSeen = (maxSeen === null) ? ts : Math.max(maxSeen, ts)\`.
   - **Deduplication check**: each \`id\` tracks the timestamp \`lastAcceptedTs\` of its most recently \`"ACCEPTED"\` occurrence. If \`id\` has a \`lastAcceptedTs\` AND \`Math.abs(ts - lastAcceptedTs) <= dedupSpan\`, classify as \`"DUPLICATE"\` (leaving \`lastAcceptedTs\` unchanged at the previously accepted occurrence).
   - Otherwise set \`lastAcceptedTs[id] = ts\` and classify as \`"ACCEPTED"\`.

Return \`{ outcomes, accepted, duplicates, late }\`.`,
  submission: SUB_8,
  surgicalFixSubmission: SUB_8.replace(
    "assert.strictEqual(r.outcomes[2], 'DUPLICATE');",
    "assert.strictEqual(r.outcomes[2], 'ACCEPTED');",
  ),
  oracle(input) {
    let maxSeen = null;
    const accMap = new Map();
    const outcomes = [];
    let accepted = 0, duplicates = 0, late = 0;
    for (const ev of input.events) {
      const wm = maxSeen === null ? -Infinity : maxSeen - input.allowedLateness;
      if (ev.ts < wm) {
        late += 1;
        outcomes.push('LATE');
        continue;
      }
      maxSeen = maxSeen === null ? ev.ts : Math.max(maxSeen, ev.ts);
      if (accMap.has(ev.id) && Math.abs(ev.ts - accMap.get(ev.id)) <= input.dedupSpan) {
        duplicates += 1;
        outcomes.push('DUPLICATE');
      } else {
        accMap.set(ev.id, ev.ts);
        accepted += 1;
        outcomes.push('ACCEPTED');
      }
    }
    return { outcomes, accepted, duplicates, late };
  },
  buildHiddenVectors() {
    const rng = mulberry32(710008);
    const vecs = [];
    const ids = ['k1', 'k2', 'k3'];
    for (let t = 0; t < 180; t++) {
      let baseTs = 10;
      const events = [];
      for (let s = 0; s < 26; s++) {
        baseTs += Math.floor(rng() * 7);
        const jitter = Math.floor(rng() * 15) - 7;
        events.push({ id: ids[Math.floor(rng() * ids.length)], ts: Math.max(0, baseTs + jitter) });
      }
      vecs.push({
        allowedLateness: 3 + Math.floor(rng() * 6),
        dedupSpan: 4 + Math.floor(rng() * 9),
        events,
      });
    }
    return vecs;
  },
});

export const TASKS_PART1 = [
  TASK_1,
  TASK_2,
  TASK_3,
  TASK_4,
  TASK_5,
  TASK_6,
  TASK_7,
  TASK_8,
];
