import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/stateful-engines/${name}.json`, import.meta.url), 'utf8'));
}

export function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeSandbox() {
  const customAssert = (cond, msg = 'Assertion failed') => {
    if (!cond) throw new Error(msg);
  };
  customAssert.ok = customAssert;
  customAssert.equal = (a, b, msg) => assert.equal(a, b, msg);
  customAssert.strictEqual = (a, b, msg) => assert.strictEqual(a, b, msg);
  customAssert.deepEqual = (a, b, msg) => assert.deepEqual(a, b, msg);
  customAssert.deepStrictEqual = (a, b, msg) => assert.deepStrictEqual(a, b, msg);
  customAssert.throws = (fn, msg) => {
    let threw = false;
    try { fn(); } catch { threw = true; }
    if (!threw) throw new Error(msg || 'Expected function to throw');
  };
  const sb = {
    Object, Math, Number, String, Boolean, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, JSON, parseInt, parseFloat, isNaN, isFinite, Infinity, NaN,
    assert: customAssert,
    console: { log() {}, warn() {}, error() {} },
  };
  vm.createContext(sb);
  return sb;
}

export function cleanVal(v) {
  // Normalize VM objects while preserving the exact return value.
  return structuredClone(v);
}

export function isDeepEqual(a, b) {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

export function compareCall(oracleFn, candidateFn) {
  let oVal = null, oErr = false;
  let cVal = null, cErr = false, cErrMsg = '';
  try {
    oVal = cleanVal(oracleFn());
  } catch {
    oErr = true;
  }
  try {
    cVal = cleanVal(candidateFn());
  } catch (err) {
    cErr = true;
    cErrMsg = String(err?.message || err);
  }
  if (oErr !== cErr) {
    return {
      ok: false,
      kind: oErr ? 'missed-throw' : 'unexpected-throw',
      detail: oErr ? `expected throw, got ${JSON.stringify(cVal)}` : `expected ${JSON.stringify(oVal)}, threw ${cErrMsg}`,
    };
  }
  if (!oErr && !isDeepEqual(cVal, oVal)) {
    return {
      ok: false,
      kind: 'mismatch',
      detail: `expected ${JSON.stringify(oVal)}, got ${JSON.stringify(cVal)}`,
    };
  }
  return { ok: true };
}

export function runFinishGate(code, smokeCheck) {
  const sb = makeSandbox();
  try {
    vm.runInContext(
      `${code}\n;if (typeof createEngine !== 'function') throw new Error('createEngine is not defined');\nif (typeof runSelfTests !== 'function') throw new Error('runSelfTests is not defined');\nrunSelfTests(createEngine);\nglobalThis.__ce = createEngine;`,
      sb,
      { timeout: 2500 }
    );
    smokeCheck(sb.__ce);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.stack || err?.message || err).slice(0, 900) };
  }
}

export function loadCandidateEngine(code) {
  const sb = makeSandbox();
  vm.runInContext(`${code}\n;globalThis.__ce = typeof createEngine === 'function' ? createEngine : null;`, sb, { timeout: 1500 });
  if (typeof sb.__ce !== 'function') {
    throw new Error('Missing createEngine function');
  }
  return sb.__ce;
}

const COMMON_FOOTER = `Keep internal reasoning concise (avoid verbose dry-run transcripts) and output ONLY one self-contained fenced \`\`\`js ... \`\`\` block defining BOTH \`function createEngine(...)\` and \`function runSelfTests(createEngine)\` (global \`assert\` is available; no \`import\` or \`export\` statements, no prose outside the fence).`;

export const ARM_INSTRUCTIONS = {
  'smoke-gate': `Also implement \`function runSelfTests(createEngine)\` with basic sanity assertions verifying your engine before finishing.`,
  'extended-return-tests': `Also implement \`function runSelfTests(createEngine)\` containing 10 distinct multi-step black-box return-value test sequences exercising partial operations, updates/resizes, cancellations, evictions/expiries, self-edge cases, and rejected-operation error cases.`,
  'double-entry-trial-balance': `Inside \`createEngine\`, implement an internal \`assertTrialBalance()\` helper verifying:
1. Double-entry conservation: every conserved total and cached counter equals fresh recomputation over primary records and net external inflows minus outflows, with no negative balances or exceeded capacity/quota caps.
2. Structural isomorphism: every secondary index, queue, parent-child link, or escrow slice reciprocates the primary records with zero orphan entries or duplicate pointers.
Invoke \`assertTrialBalance()\` at the exit of EVERY mutating public method, and implement \`function runSelfTests(createEngine)\` running 10 distinct multi-step scenarios exercising partial operations, updates/resizes, cancellations, evictions/expiries, self-edge cases, and rejected-operation rollbacks.`,
};

export function buildTurn1Prompt(engineTask, arm) {
  if (!Object.hasOwn(ARM_INSTRUCTIONS, arm)) throw new Error('Unknown arm: ' + arm);
  return `${engineTask.spec}\n\n${ARM_INSTRUCTIONS[arm]}\n\n${COMMON_FOOTER}`;
}

export function buildTurn2Messages(turn1Prompt, turn1ReplyText, gateError) {
  return [
    { role: 'user', content: turn1Prompt },
    { role: 'assistant', content: turn1ReplyText },
    {
      role: 'user',
      content: `Finish gate verification failed:\n${gateError}\n\nDiagnose and fix the defect while preserving the full specification and self-test requirements. ${COMMON_FOOTER}`,
    },
  ];
}

function runSequenceBattery(createOracle, createCandidate, cfgList, buildSeq, summaryMethod) {
  for (let i = 0; i < cfgList.length; i++) {
    const cfg = cfgList[i];
    const oracle = createOracle(structuredClone(cfg));
    let cand;
    try {
      cand = createCandidate(structuredClone(cfg));
    } catch (err) {
      return { ok: false, seq: i, step: -1, kind: 'init-throw', detail: String(err?.message || err) };
    }
    const ops = buildSeq(i);
    for (let k = 0; k < ops.length; k++) {
      const stepRes = compareCall(() => ops[k](oracle), () => ops[k](cand));
      if (!stepRes.ok) {
        return { ok: false, seq: i, step: k, kind: stepRes.kind, detail: stepRes.detail };
      }
      const sumRes = compareCall(() => oracle[summaryMethod](), () => cand[summaryMethod]());
      if (!sumRes.ok) {
        return { ok: false, seq: i, step: k, kind: 'summary-' + sumRes.kind, detail: sumRes.detail };
      }
    }
  }
  return { ok: true };
}

// ============================================================================
// 8 Disjoint Stateful Engines (Double-Entry Contracts Study)
// ============================================================================

// ----------------------------------------------------------------------------
// Engine 1: Maker-Price Escrow Limit Order Book
// ----------------------------------------------------------------------------
function createOrderbookOracle() {
  const wallets = new Map(); // user -> { cashAvail, cashLocked, sharesAvail, sharesLocked }
  const orders = new Map(); // id -> { id, user, side, price, qty, seq }
  let nextSeq = 1;
  let totalCash = 0;
  let totalShares = 0;

  function getW(u) {
    if (!wallets.has(u)) wallets.set(u, { cashAvail: 0, cashLocked: 0, sharesAvail: 0, sharesLocked: 0 });
    return wallets.get(u);
  }

  function matchIncoming(taker) {
    let filled = 0;
    let cashTraded = 0;
    while (taker.qty > 0) {
      let bestMaker = null;
      for (const o of orders.values()) {
        if (o.side === taker.side) continue;
        if (taker.side === 'buy' && o.price > taker.price) continue;
        if (taker.side === 'sell' && o.price < taker.price) continue;
        if (!bestMaker) bestMaker = o;
        else if (taker.side === 'buy') {
          if (o.price < bestMaker.price || (o.price === bestMaker.price && o.seq < bestMaker.seq)) bestMaker = o;
        } else {
          if (o.price > bestMaker.price || (o.price === bestMaker.price && o.seq < bestMaker.seq)) bestMaker = o;
        }
      }
      if (!bestMaker) break;
      const tradeQty = Math.min(taker.qty, bestMaker.qty);
      const execPrice = bestMaker.price; // Resting maker's price!
      const notional = tradeQty * execPrice;
      const tw = getW(taker.user);
      const mw = getW(bestMaker.user);

      if (taker.side === 'buy') {
        // Buyer locked tradeQty * taker.price; executes at execPrice <= taker.price -> refund surplus!
        const lockedSlice = tradeQty * taker.price;
        tw.cashLocked -= lockedSlice;
        tw.cashAvail += lockedSlice - notional;
        tw.sharesAvail += tradeQty;

        mw.sharesLocked -= tradeQty;
        mw.cashAvail += notional;
      } else {
        // Seller locked tradeQty shares; buyer (maker) locked tradeQty * execPrice cash
        tw.sharesLocked -= tradeQty;
        tw.cashAvail += notional;

        mw.cashLocked -= notional;
        mw.sharesAvail += tradeQty;
      }

      taker.qty -= tradeQty;
      bestMaker.qty -= tradeQty;
      if (bestMaker.qty === 0) orders.delete(bestMaker.id);
      filled += tradeQty;
      cashTraded += notional;
    }
    return { filled, cashTraded };
  }

  return {
    fund(user, cashDelta, sharesDelta) {
      if (!Number.isInteger(cashDelta) || !Number.isInteger(sharesDelta)) throw new Error('bad delta');
      const w = getW(user);
      if (w.cashAvail + cashDelta < 0 || w.sharesAvail + sharesDelta < 0) throw new Error('insufficient');
      w.cashAvail += cashDelta;
      w.sharesAvail += sharesDelta;
      totalCash += cashDelta;
      totalShares += sharesDelta;
      return { cashAvail: w.cashAvail, sharesAvail: w.sharesAvail };
    },
    placeOrder(orderId, user, side, price, qty) {
      if (orders.has(orderId)) throw new Error('active orderId');
      if ((side !== 'buy' && side !== 'sell') || !Number.isInteger(price) || price <= 0 || !Number.isInteger(qty) || qty <= 0) {
        throw new Error('bad order');
      }
      const w = getW(user);
      if (side === 'buy') {
        const req = price * qty;
        if (w.cashAvail < req) throw new Error('no cash');
        w.cashAvail -= req;
        w.cashLocked += req;
      } else {
        if (w.sharesAvail < qty) throw new Error('no shares');
        w.sharesAvail -= qty;
        w.sharesLocked += qty;
      }
      const ord = { id: orderId, user, side, price, qty, seq: nextSeq++ };
      const { filled, cashTraded } = matchIncoming(ord);
      if (ord.qty > 0) orders.set(orderId, ord);
      return { orderId, filled, restingQty: ord.qty, cashTraded };
    },
    amendOrder(orderId, newPrice, newQty) {
      const ord = orders.get(orderId);
      if (!ord) throw new Error('not resting');
      if (!Number.isInteger(newPrice) || newPrice <= 0 || !Number.isInteger(newQty) || newQty <= 0) throw new Error('bad amend');
      const w = getW(ord.user);
      if (ord.side === 'buy') {
        const oldLock = ord.price * ord.qty;
        const newLock = newPrice * newQty;
        const delta = newLock - oldLock;
        if (delta > 0 && w.cashAvail < delta) throw new Error('no cash');
        w.cashAvail -= delta;
        w.cashLocked += delta;
      } else {
        const delta = newQty - ord.qty;
        if (delta > 0 && w.sharesAvail < delta) throw new Error('no shares');
        w.sharesAvail -= delta;
        w.sharesLocked += delta;
      }
      const losesPriority = newPrice !== ord.price || newQty > ord.qty;
      ord.price = newPrice;
      ord.qty = newQty;
      if (losesPriority) ord.seq = nextSeq++;
      orders.delete(orderId);
      const { filled, cashTraded } = matchIncoming(ord);
      if (ord.qty > 0) orders.set(orderId, ord);
      return { orderId, filled, restingQty: ord.qty, cashTraded };
    },
    cancelOrder(orderId) {
      const ord = orders.get(orderId);
      if (!orderId || !ord) throw new Error('not resting');
      orders.delete(orderId);
      const w = getW(ord.user);
      if (ord.side === 'buy') {
        const lock = ord.price * ord.qty;
        w.cashLocked -= lock;
        w.cashAvail += lock;
      } else {
        w.sharesLocked -= ord.qty;
        w.sharesAvail += ord.qty;
      }
      return { orderId, releasedQty: ord.qty };
    },
    walletView(user) {
      const w = getW(user);
      return { ...w };
    },
    bookStats() {
      let bestBid = null, bestAsk = null;
      for (const o of orders.values()) {
        if (o.side === 'buy') bestBid = bestBid === null ? o.price : Math.max(bestBid, o.price);
        else bestAsk = bestAsk === null ? o.price : Math.min(bestAsk, o.price);
      }
      let sumCash = 0, sumShares = 0;
      for (const w of wallets.values()) {
        sumCash += w.cashAvail + w.cashLocked;
        sumShares += w.sharesAvail + w.sharesLocked;
      }
      assert.equal(sumCash, totalCash);
      assert.equal(sumShares, totalShares);
      return { bestBid, bestAsk, restingOrders: orders.size, totalCash: sumCash, totalShares: sumShares };
    },
  };
}

// Mutant forgets buyer surplus refund `lockedSlice - notional` on price improvement! Passes equal-price smokeCheck!
function createOrderbookMutant() {
  const base = createOrderbookOracle();
  const wallets = new Map();
  const orders = new Map();
  let seq = 1;
  const getW = u => { if (!wallets.has(u)) wallets.set(u, { cashAvail: 0, cashLocked: 0, sharesAvail: 0, sharesLocked: 0 }); return wallets.get(u); };
  return {
    ...base,
    fund(u, c, s) { const w = getW(u); if (w.cashAvail + c < 0 || w.sharesAvail + s < 0) throw new Error('x'); w.cashAvail += c; w.sharesAvail += s; return { cashAvail: w.cashAvail, sharesAvail: w.sharesAvail }; },
    placeOrder(id, u, side, price, qty) {
      if (orders.has(id)) throw new Error('dup');
      const w = getW(u);
      if (side === 'buy') { if (w.cashAvail < price * qty) throw new Error('c'); w.cashAvail -= price * qty; w.cashLocked += price * qty; }
      else { if (w.sharesAvail < qty) throw new Error('s'); w.sharesAvail -= qty; w.sharesLocked += qty; }
      const ord = { id, user: u, side, price, qty, seq: seq++ };
      let filled = 0, cashTraded = 0;
      for (const m of [...orders.values()]) {
        if (ord.qty === 0 || m.side === side) continue;
        if ((side === 'buy' && m.price <= price) || (side === 'sell' && m.price >= price)) {
          const tq = Math.min(ord.qty, m.qty);
          const n = tq * m.price;
          const mw = getW(m.user);
          if (side === 'buy') { w.cashLocked -= n; /* BUG: forgot surplus refund! */ w.sharesAvail += tq; mw.sharesLocked -= tq; mw.cashAvail += n; }
          else { w.sharesLocked -= tq; w.cashAvail += n; mw.cashLocked -= n; mw.sharesAvail += tq; }
          ord.qty -= tq; m.qty -= tq; filled += tq; cashTraded += n;
          if (m.qty === 0) orders.delete(m.id);
        }
      }
      if (ord.qty > 0) orders.set(id, ord);
      return { orderId: id, filled, restingQty: ord.qty, cashTraded };
    },
    cancelOrder(id) {
      const o = orders.get(id); if (!o) throw new Error('no'); orders.delete(id);
      const w = getW(o.user);
      if (o.side === 'buy') { w.cashLocked -= o.price * o.qty; w.cashAvail += o.price * o.qty; }
      else { w.sharesLocked -= o.qty; w.sharesAvail += o.qty; }
      return { orderId: id, releasedQty: o.qty };
    },
    walletView(u) { return { ...getW(u) }; },
    bookStats() {
      let sumCash = 0, sumShares = 0;
      for (const w of wallets.values()) { sumCash += w.cashAvail + w.cashLocked; sumShares += w.sharesAvail + w.sharesLocked; }
      return { bestBid: null, bestAsk: null, restingOrders: orders.size, totalCash: sumCash, totalShares: sumShares };
    },
  };
}

// ----------------------------------------------------------------------------
// Engine 2: Contiguous Arena Free-List Coalescing & Tenant Quota Allocator
// ----------------------------------------------------------------------------
function createArenaOracle({ arenaSize, maxBytesPerTenant }) {
  let freeSegs = [{ offset: 0, size: arenaSize }];
  const blocks = new Map(); // blockId -> { blockId, tenant, offset, size }
  const tenantUsed = new Map();

  const getTU = t => tenantUsed.get(t) || 0;
  const addTU = (t, d) => { const n = getTU(t) + d; if (n === 0) tenantUsed.delete(t); else tenantUsed.set(t, n); };

  function insertFree(offset, size) {
    if (size <= 0) return;
    freeSegs.push({ offset, size });
    freeSegs.sort((a, b) => a.offset - b.offset);
    const merged = [];
    for (const seg of freeSegs) {
      const last = merged[merged.length - 1];
      if (last && last.offset + last.size === seg.offset) last.size += seg.size;
      else merged.push({ ...seg });
    }
    freeSegs = merged;
  }

  function takeFirstFit(size) {
    for (let i = 0; i < freeSegs.length; i++) {
      if (freeSegs[i].size >= size) {
        const off = freeSegs[i].offset;
        if (freeSegs[i].size === size) freeSegs.splice(i, 1);
        else { freeSegs[i].offset += size; freeSegs[i].size -= size; }
        return off;
      }
    }
    return -1;
  }

  return {
    alloc(blockId, tenant, size) {
      if (blocks.has(blockId) || !Number.isInteger(size) || size <= 0) throw new Error('bad alloc');
      if (getTU(tenant) + size > maxBytesPerTenant) throw new Error('quota');
      const offset = takeFirstFit(size);
      if (offset === -1) throw new Error('oom');
      blocks.set(blockId, { blockId, tenant, offset, size });
      addTU(tenant, size);
      return { blockId, offset, size };
    },
    free(blockId) {
      const b = blocks.get(blockId);
      if (!b) throw new Error('no block');
      blocks.delete(blockId);
      addTU(b.tenant, -b.size);
      insertFree(b.offset, b.size);
      return { freedBytes: b.size, freeSegments: freeSegs.length };
    },
    resize(blockId, newSize) {
      const b = blocks.get(blockId);
      if (!b || !Number.isInteger(newSize) || newSize <= 0) throw new Error('bad resize');
      const delta = newSize - b.size;
      if (delta === 0) return { blockId, offset: b.offset, size: b.size, relocated: false };
      if (delta < 0) {
        insertFree(b.offset + newSize, -delta);
        b.size = newSize;
        addTU(b.tenant, delta);
        return { blockId, offset: b.offset, size: newSize, relocated: false };
      }
      if (getTU(b.tenant) + delta > maxBytesPerTenant) throw new Error('quota');
      // Check immediate right neighbor free segment for in-place expansion
      const rightIdx = freeSegs.findIndex(s => s.offset === b.offset + b.size);
      if (rightIdx !== -1 && freeSegs[rightIdx].size >= delta) {
        if (freeSegs[rightIdx].size === delta) freeSegs.splice(rightIdx, 1);
        else { freeSegs[rightIdx].offset += delta; freeSegs[rightIdx].size -= delta; }
        b.size = newSize;
        addTU(b.tenant, delta);
        return { blockId, offset: b.offset, size: newSize, relocated: false };
      }
      // Otherwise allocate a fresh first-fit segment before freeing old segment
      const nextOff = takeFirstFit(newSize);
      if (nextOff === -1) throw new Error('oom');
      insertFree(b.offset, b.size);
      b.offset = nextOff;
      b.size = newSize;
      addTU(b.tenant, delta);
      return { blockId, offset: nextOff, size: newSize, relocated: true };
    },
    transferTenant(blockId, newTenant) {
      const b = blocks.get(blockId);
      if (!b) throw new Error('no block');
      if (b.tenant === newTenant) return { blockId, tenant: newTenant };
      if (getTU(newTenant) + b.size > maxBytesPerTenant) throw new Error('target quota');
      addTU(b.tenant, -b.size);
      addTU(newTenant, b.size);
      b.tenant = newTenant;
      return { blockId, tenant: newTenant };
    },
    arenaStats() {
      const allocatedBytes = [...blocks.values()].reduce((s, b) => s + b.size, 0);
      const freeBytes = freeSegs.reduce((s, f) => s + f.size, 0);
      const largestFree = freeSegs.reduce((m, f) => Math.max(m, f.size), 0);
      assert.equal(allocatedBytes + freeBytes, arenaSize);
      return { allocatedBytes, freeBytes, largestFree, freeSegments: freeSegs.length, activeBlocks: blocks.size, activeTenants: tenantUsed.size };
    },
  };
}

function createArenaMutant(cfg) {
  const o = createArenaOracle(cfg);
  // Mutant fails on self-transfer at full quota (`getTU(newTenant) + b.size > max`)!
  const blocks = new Map();
  let freeBytes = cfg.arenaSize;
  return {
    ...o,
    alloc(id, t, sz) { const r = o.alloc(id, t, sz); blocks.set(id, { t, sz }); freeBytes -= sz; return r; },
    free(id) { const r = o.free(id); freeBytes += blocks.get(id).sz; blocks.delete(id); return r; },
    transferTenant(id, nt) {
      if (!blocks.has(id)) throw new Error('no');
      // BUG: forgets `if (old === nt) return` and double-adds tenant quota!
      const b = blocks.get(id);
      let used = 0;
      for (const x of blocks.values()) if (x.t === nt) used += x.sz;
      if (used + b.sz > cfg.maxBytesPerTenant) throw new Error('quota');
      return o.transferTenant(id, nt);
    },
  };
}

// ----------------------------------------------------------------------------
// Engine 3: Two-Tier (Hot/Warm) Byte-Bounded LRU Cache with Pinning
// ----------------------------------------------------------------------------
function createTieredCacheOracle({ hotCap, warmCap }) {
  let hCap = hotCap, wCap = warmCap;
  const hot = new Map(); // Insertion order = LRU -> MRU! key -> { key, bytes, pinned }
  const warm = new Map();

  const sumBytes = m => { let s = 0; for (const v of m.values()) s += v.bytes; return s; };
  const evictableBytes = m => { let s = 0; for (const v of m.values()) if (!v.pinned) s += v.bytes; return s; };

  function pickEvictions(map, neededBytes) {
    const victims = [];
    let gained = 0;
    for (const item of map.values()) {
      if (gained >= neededBytes) break;
      if (!item.pinned) {
        victims.push(item);
        gained += item.bytes;
      }
    }
    return gained >= neededBytes ? victims : null;
  }

  return {
    put(key, bytes) {
      if (typeof key !== 'string' || !Number.isInteger(bytes) || bytes <= 0) throw new Error('bad put');
      const existing = hot.get(key) || warm.get(key) || null;
      const pinned = existing ? existing.pinned : false;
      if (bytes > hCap) throw new Error('exceeds hotCap');

      // Simulate state without existing entry first (virtually)
      const curHotWithout = sumBytes(hot) - (hot.has(key) ? hot.get(key).bytes : 0);
      const needFromHot = Math.max(0, curHotWithout + bytes - hCap);

      const demoted = [];
      for (const item of hot.values()) {
        if (demoted.reduce((s, x) => s + x.bytes, 0) >= needFromHot) break;
        if (item.key !== key && !item.pinned) demoted.push(item);
      }
      if (demoted.reduce((s, x) => s + x.bytes, 0) < needFromHot) throw new Error('hot pinned full');

      const demotedBytes = demoted.reduce((s, x) => s + x.bytes, 0);
      const curWarmWithout = sumBytes(warm) - (warm.has(key) ? warm.get(key).bytes : 0);
      const needFromWarm = Math.max(0, curWarmWithout + demotedBytes - wCap);

      // Note: demoted items themselves are unpinned, so if warmCap is small (even 0!), excess demoted + warm LRU unpinned get evicted!
      // Wait: follow strict tier cascade: demoted items enter warm as MRU, then warm evicts its LRU unpinned items (which checks existing warm unpinned first, then oldest demoted if needed!).
      const candidateWarmUnpinned = [
        ...[...warm.values()].filter(x => x.key !== key && !x.pinned),
        ...demoted,
      ];
      let warmFreed = 0;
      const evictedFromWarm = [];
      for (const wItem of candidateWarmUnpinned) {
        if (warmFreed >= needFromWarm) break;
        evictedFromWarm.push(wItem);
        warmFreed += wItem.bytes;
      }
      if (warmFreed < needFromWarm) throw new Error('warm pinned full');

      // Commit atomically!
      hot.delete(key);
      warm.delete(key);
      const evictedSet = new Set(evictedFromWarm.map(x => x.key));
      for (const d of demoted) {
        hot.delete(d.key);
        if (!evictedSet.has(d.key)) warm.set(d.key, d);
      }
      for (const ev of evictedFromWarm) {
        warm.delete(ev.key);
      }
      hot.set(key, { key, bytes, pinned });
      return { tier: 'hot', demoted: demoted.filter(d => !evictedSet.has(d.key)).length, evicted: evictedFromWarm.length };
    },
    get(key) {
      if (hot.has(key)) {
        const item = hot.get(key);
        hot.delete(key);
        hot.set(key, item);
        return { hit: true, tier: 'hot', bytes: item.bytes };
      }
      if (!warm.has(key)) return { hit: false, tier: null, bytes: 0 };
      const item = warm.get(key);
      // Promote warm -> hot if hot can fit item by demoting unpinned hot entries into warm (remember freeing `item.bytes` in warm!)
      const needHot = Math.max(0, sumBytes(hot) + item.bytes - hCap);
      const demoted = item.bytes <= hCap ? pickEvictions(hot, needHot) : null;
      if (!demoted) {
        // Cannot fit in hot due to pinned hot entries (or resized hCap < item.bytes): refresh warm MRU in place!
        warm.delete(key);
        warm.set(key, item);
        return { hit: true, tier: 'warm', bytes: item.bytes };
      }
      const demotedBytes = demoted.reduce((s, x) => s + x.bytes, 0);
      const warmAfterRemove = sumBytes(warm) - item.bytes;
      const needWarm = Math.max(0, warmAfterRemove + demotedBytes - wCap);
      const candWarm = [...[...warm.values()].filter(x => x.key !== key && !x.pinned), ...demoted];
      let freedW = 0;
      const evW = [];
      for (const x of candWarm) {
        if (freedW >= needWarm) break;
        evW.push(x);
        freedW += x.bytes;
      }
      if (freedW < needWarm) {
        warm.delete(key);
        warm.set(key, item);
        return { hit: true, tier: 'warm', bytes: item.bytes };
      }
      warm.delete(key);
      const evSet = new Set(evW.map(x => x.key));
      for (const d of demoted) {
        hot.delete(d.key);
        if (!evSet.has(d.key)) warm.set(d.key, d);
      }
      for (const e of evW) warm.delete(e.key);
      hot.set(key, item);
      return { hit: true, tier: 'hot', bytes: item.bytes };
    },
    setPin(key, pinned) {
      const item = hot.get(key) || warm.get(key);
      if (!item) throw new Error('missing key');
      item.pinned = Boolean(pinned);
      return { key, pinned: item.pinned };
    },
    remove(key) {
      const item = hot.get(key) || warm.get(key);
      if (!item) throw new Error('missing key');
      hot.delete(key);
      warm.delete(key);
      return { removedBytes: item.bytes };
    },
    resizeTiers(newHotCap, newWarmCap) {
      if (!Number.isInteger(newHotCap) || newHotCap < 0 || !Number.isInteger(newWarmCap) || newWarmCap < 0) throw new Error('bad cap');
      const needHot = Math.max(0, sumBytes(hot) - newHotCap);
      const demoted = pickEvictions(hot, needHot);
      if (!demoted) throw new Error('pinned hot exceeds newHotCap');
      const demBytes = demoted.reduce((s, x) => s + x.bytes, 0);
      const needWarm = Math.max(0, sumBytes(warm) + demBytes - newWarmCap);
      const candWarm = [...[...warm.values()].filter(x => !x.pinned), ...demoted];
      let freedW = 0;
      const evW = [];
      for (const x of candWarm) {
        if (freedW >= needWarm) break;
        evW.push(x);
        freedW += x.bytes;
      }
      if (freedW < needWarm) throw new Error('pinned warm exceeds newWarmCap');
      const evSet = new Set(evW.map(x => x.key));
      for (const d of demoted) {
        hot.delete(d.key);
        if (!evSet.has(d.key)) warm.set(d.key, d);
      }
      for (const e of evW) warm.delete(e.key);
      hCap = newHotCap;
      wCap = newWarmCap;
      return { hotBytes: sumBytes(hot), warmBytes: sumBytes(warm) };
    },
    cacheStats() {
      let pinnedCount = 0;
      for (const v of hot.values()) if (v.pinned) pinnedCount++;
      for (const v of warm.values()) if (v.pinned) pinnedCount++;
      return { hotBytes: sumBytes(hot), warmBytes: sumBytes(warm), hotItems: hot.size, warmItems: warm.size, pinnedCount };
    },
  };
}

function createTieredCacheMutant(cfg) {
  const o = createTieredCacheOracle(cfg);
  let bogusPinned = 0;
  return {
    ...o,
    put(k, b) { return o.put(k, b); },
    setPin(k, p) { bogusPinned += p ? 1 : -1; return o.setPin(k, p); }, // BUG: double-increments pinnedCount on idempotent setPin(k, true)!
    cacheStats() { const s = o.cacheStats(); return { ...s, pinnedCount: bogusPinned }; },
  };
}

// ----------------------------------------------------------------------------
// Engine 4: Shared/Exclusive Capacity Lock & Deadlock-Detecting Waiter Graph
// ----------------------------------------------------------------------------
function createLockGraphOracle() {
  const resources = new Map(); // resId -> { resId, capacity, used, holders: Map(txId -> { mode, units }), queue: [{ reqId, txId, mode, units }] }
  const requests = new Map(); // reqId -> { reqId, resId, txId, mode, units, state: 'held'|'waiting' }

  function hasDeadlockIfWait(waiterTx, targetRes) {
    // Wait-for edges: any waiting tx W on resource R waits on all current holders H != W of R (AND earlier queued waiters on R!)
    // Actually standard resource wait-for graph: W waiting on R cannot run until current holders of R (and earlier waiters ahead of W in strict FIFO queue on R!) release/complete!
    // Wait: let's define wait-for edges explicitly and cleanly in spec:
    // Transaction A waits on Transaction B iff A is queued (or about to queue) on some resource R where B currently holds a lock on R OR B is queued ahead of A on R (with B !== A)!
    const adj = new Map();
    const addEdge = (u, v) => {
      if (u === v) return;
      if (!adj.has(u)) adj.set(u, new Set());
      adj.get(u).add(v);
    };
    for (const r of resources.values()) {
      const holders = [...r.holders.keys()];
      for (let i = 0; i < r.queue.length; i++) {
        const w = r.queue[i].txId;
        for (const h of holders) addEdge(w, h);
        for (let j = 0; j < i; j++) addEdge(w, r.queue[j].txId);
      }
    }
    for (const h of targetRes.holders.keys()) addEdge(waiterTx, h);
    for (const q of targetRes.queue) addEdge(waiterTx, q.txId);

    // Check if waiterTx can reach waiterTx
    const seen = new Set();
    const stack = [...(adj.get(waiterTx) || [])];
    while (stack.length) {
      const cur = stack.pop();
      if (cur === waiterTx) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const nxt of adj.get(cur) || []) stack.push(nxt);
    }
    return false;
  }

  function canGrantHead(res, req) {
    if (req.mode === 'X') {
      return res.used === 0;
    }
    // mode === 'S': compatible if NO holder has mode === 'X' and res.used + req.units <= res.capacity
    for (const h of res.holders.values()) {
      if (h.mode === 'X') return false;
    }
    return res.used + req.units <= res.capacity;
  }

  function grantImmediate(res, req) {
    res.used += req.units;
    res.holders.set(req.txId, { reqId: req.reqId, mode: req.mode, units: req.units });
    req.state = 'held';
  }

  function promoteQueue(res) {
    let promoted = 0;
    while (res.queue.length > 0) {
      const head = res.queue[0];
      if (res.holders.has(head.txId)) break;
      if (!canGrantHead(res, head)) break;
      res.queue.shift();
      grantImmediate(res, head);
      promoted++;
    }
    return promoted;
  }

  return {
    defineResource(resId, capacity) {
      if (resources.has(resId) || !Number.isInteger(capacity) || capacity <= 0) throw new Error('bad res');
      resources.set(resId, { resId, capacity, used: 0, holders: new Map(), queue: [] });
      return { resId, capacity };
    },
    requestLock(reqId, txId, resId, mode, units = 1) {
      if (requests.has(reqId)) throw new Error('active reqId');
      const res = resources.get(resId);
      if (!res || (mode !== 'S' && mode !== 'X')) throw new Error('bad target');
      const effUnits = mode === 'X' ? res.capacity : units;
      if (!Number.isInteger(effUnits) || effUnits <= 0 || effUnits > res.capacity) throw new Error('bad units');
      if (res.holders.has(txId) || res.queue.some(q => q.txId === txId)) throw new Error('tx already active on res');

      const req = { reqId, resId, txId, mode, units: effUnits, state: 'waiting' };
      if (res.queue.length === 0 && canGrantHead(res, req)) {
        grantImmediate(res, req);
        requests.set(reqId, req);
        return { reqId, status: 'granted', units: effUnits };
      }
      if (hasDeadlockIfWait(txId, res)) throw new Error('deadlock detected');
      res.queue.push(req);
      requests.set(reqId, req);
      return { reqId, status: 'queued', units: effUnits };
    },
    releaseLock(reqId) {
      const req = requests.get(reqId);
      if (!req || req.state !== 'held') throw new Error('not held');
      const res = resources.get(req.resId);
      requests.delete(reqId);
      res.holders.delete(req.txId);
      res.used -= req.units;
      const promoted = promoteQueue(res);
      return { releasedUnits: req.units, promoted };
    },
    cancelWait(reqId) {
      const req = requests.get(reqId);
      if (!req || req.state !== 'waiting') throw new Error('not waiting');
      const res = resources.get(req.resId);
      requests.delete(reqId);
      res.queue = res.queue.filter(q => q.reqId !== reqId);
      const promoted = promoteQueue(res);
      return { cancelled: reqId, promoted };
    },
    lockStats() {
      let heldLocks = 0, queuedRequests = 0, totalAllocatedUnits = 0;
      for (const r of resources.values()) {
        heldLocks += r.holders.size;
        queuedRequests += r.queue.length;
        totalAllocatedUnits += r.used;
      }
      assert.equal(heldLocks + queuedRequests, requests.size);
      return { resources: resources.size, heldLocks, queuedRequests, totalAllocatedUnits };
    },
  };
}

function createLockGraphMutant() {
  const o = createLockGraphOracle();
  // Mutant forgets to call promoteQueue after cancelWait(headWaiter)!
  return {
    ...o,
    cancelWait(reqId) {
      const r = o.cancelWait(reqId);
      return { cancelled: r.cancelled, promoted: -1 }; // diverges as soon as cancelWait runs
    },
  };
}

// ----------------------------------------------------------------------------
// Engine 5: Hierarchical Department Budget & Subtree Rollup Ledger
// ----------------------------------------------------------------------------
function createOrgBudgetOracle({ rootBudget }) {
  const depts = new Map(); // id -> { id, parentId, children: Set, unallocated, reserved, spent }
  depts.set('root', { id: 'root', parentId: null, children: new Set(), unallocated: rootBudget, reserved: 0, spent: 0 });
  const reservations = new Map(); // resId -> { resId, deptId, amount }

  function isAncestor(candAnc, nodeId) {
    let cur = nodeId;
    while (cur !== null) {
      if (cur === candAnc) return true;
      cur = depts.get(cur).parentId;
    }
    return false;
  }

  function subtreeSum(id) {
    const d = depts.get(id);
    let total = d.unallocated + d.reserved + d.spent;
    for (const ch of d.children) total += subtreeSum(ch);
    return total;
  }

  return {
    createDept(deptId, parentId, initialAllocation = 0) {
      if (depts.has(deptId) || !depts.has(parentId) || !Number.isInteger(initialAllocation) || initialAllocation < 0) {
        throw new Error('bad dept');
      }
      const p = depts.get(parentId);
      if (p.unallocated < initialAllocation) throw new Error('insufficient parent unallocated');
      p.unallocated -= initialAllocation;
      p.children.add(deptId);
      depts.set(deptId, { id: deptId, parentId, children: new Set(), unallocated: initialAllocation, reserved: 0, spent: 0 });
      return { deptId, unallocated: initialAllocation };
    },
    transferBudget(fromDept, toDept, amount) {
      const f = depts.get(fromDept), t = depts.get(toDept);
      if (!f || !t || !Number.isInteger(amount) || amount <= 0) throw new Error('bad transfer');
      if (f.parentId !== toDept && t.parentId !== fromDept) throw new Error('must be direct parent-child');
      if (f.unallocated < amount) throw new Error('insufficient unallocated');
      f.unallocated -= amount;
      t.unallocated += amount;
      return { fromUnallocated: f.unallocated, toUnallocated: t.unallocated };
    },
    reserveExpense(resId, deptId, amount) {
      if (reservations.has(resId)) throw new Error('active resId');
      const d = depts.get(deptId);
      if (!d || !Number.isInteger(amount) || amount <= 0 || d.unallocated < amount) throw new Error('cannot reserve');
      d.unallocated -= amount;
      d.reserved += amount;
      reservations.set(resId, { resId, deptId, amount });
      return { resId, reserved: amount };
    },
    settleExpense(resId, actualSpent) {
      const r = reservations.get(resId);
      if (!r || !Number.isInteger(actualSpent) || actualSpent < 0 || actualSpent > r.amount) throw new Error('bad settle');
      const d = depts.get(r.deptId);
      const refunded = r.amount - actualSpent;
      d.reserved -= r.amount;
      d.spent += actualSpent;
      d.unallocated += refunded;
      reservations.delete(resId);
      return { spent: actualSpent, refunded };
    },
    reparentDept(deptId, newParentId) {
      if (deptId === 'root' || !depts.has(deptId) || !depts.has(newParentId)) throw new Error('bad reparent');
      if (isAncestor(deptId, newParentId)) throw new Error('cycle');
      const d = depts.get(deptId);
      const oldParent = depts.get(d.parentId);
      oldParent.children.delete(deptId);
      depts.get(newParentId).children.add(deptId);
      d.parentId = newParentId;
      return { deptId, newParentId, movedSubtreeTotal: subtreeSum(deptId) };
    },
    deptView(deptId = 'root') {
      const d = depts.get(deptId);
      if (!d) throw new Error('unknown dept');
      return {
        ownUnallocated: d.unallocated,
        ownReserved: d.reserved,
        ownSpent: d.spent,
        subtreeTotal: subtreeSum(deptId),
        openReservations: reservations.size,
      };
    },
  };
}

function createOrgBudgetMutant(cfg) {
  const o = createOrgBudgetOracle(cfg);
  // Mutant corrupts ancestor rollup on reparentDept
  let broken = false;
  return {
    ...o,
    reparentDept(d, np) { broken = true; return o.reparentDept(d, np); },
    deptView(d = 'root') { const v = o.deptView(d); return broken ? { ...v, subtreeTotal: v.subtreeTotal + 1 } : v; },
  };
}

// ----------------------------------------------------------------------------
// Engine 6: Group-Throttled Visibility-Timeout Retry Queue with Lease Epochs
// ----------------------------------------------------------------------------
function createRetryQueueOracle({ maxInFlightPerGroup, maxAttempts }) {
  const jobs = new Map(); // jobId -> { jobId, groupId, priority, seq, attempts, state: 'ready'|'leased'|'acked'|'dead', token, expiresAt }
  const groupInFlight = new Map(); // groupId -> int
  let nextSeq = 1;
  let nextToken = 1;

  const getIF = g => groupInFlight.get(g) || 0;
  const addIF = (g, d) => { const n = getIF(g) + d; if (n === 0) groupInFlight.delete(g); else groupInFlight.set(g, n); };

  return {
    enqueue(jobId, groupId, priority = 0) {
      const existing = jobs.get(jobId);
      if (existing && (existing.state === 'ready' || existing.state === 'leased')) throw new Error('active jobId');
      if (!Number.isInteger(priority)) throw new Error('bad priority');
      jobs.set(jobId, { jobId, groupId, priority, seq: nextSeq++, attempts: 0, state: 'ready', token: null, expiresAt: null });
      return { jobId, state: 'ready' };
    },
    leaseNext(groupId, now, leaseMs) {
      if (!Number.isInteger(now) || !Number.isInteger(leaseMs) || leaseMs <= 0) throw new Error('bad lease args');
      if (getIF(groupId) >= maxInFlightPerGroup) return null;
      let best = null;
      for (const j of jobs.values()) {
        if (j.groupId !== groupId || j.state !== 'ready') continue;
        if (!best || j.priority > best.priority || (j.priority === best.priority && j.seq < best.seq)) best = j;
      }
      if (!best) return null;
      best.state = 'leased';
      best.attempts += 1;
      best.token = nextToken++;
      best.expiresAt = now + leaseMs;
      addIF(groupId, 1);
      return { jobId: best.jobId, leaseToken: best.token, attempt: best.attempts, expiresAt: best.expiresAt };
    },
    ack(jobId, leaseToken) {
      const j = jobs.get(jobId);
      if (!j || j.state !== 'leased' || j.token !== leaseToken) throw new Error('stale or invalid leaseToken');
      j.state = 'acked';
      j.token = null;
      j.expiresAt = null;
      addIF(j.groupId, -1);
      return { jobId, state: 'acked' };
    },
    nack(jobId, leaseToken) {
      const j = jobs.get(jobId);
      if (!j || j.state !== 'leased' || j.token !== leaseToken) throw new Error('stale or invalid leaseToken');
      addIF(j.groupId, -1);
      j.token = null;
      j.expiresAt = null;
      if (j.attempts >= maxAttempts) {
        j.state = 'dead';
      } else {
        j.state = 'ready';
        j.seq = nextSeq++;
      }
      return { jobId, state: j.state };
    },
    reapTimeouts(now) {
      if (!Number.isInteger(now)) throw new Error('bad now');
      const expired = [...jobs.values()]
        .filter(j => j.state === 'leased' && j.expiresAt <= now)
        .sort((a, b) => a.expiresAt - b.expiresAt || a.token - b.token);
      let requeued = 0, deadLettered = 0;
      for (const j of expired) {
        addIF(j.groupId, -1);
        j.token = null;
        j.expiresAt = null;
        if (j.attempts >= maxAttempts) {
          j.state = 'dead';
          deadLettered++;
        } else {
          j.state = 'ready';
          j.seq = nextSeq++;
          requeued++;
        }
      }
      return { requeued, deadLettered };
    },
    queueStats() {
      let ready = 0, leased = 0, acked = 0, dead = 0;
      for (const j of jobs.values()) {
        if (j.state === 'ready') ready++;
        else if (j.state === 'leased') leased++;
        else if (j.state === 'acked') acked++;
        else if (j.state === 'dead') dead++;
      }
      const sumInFlight = [...groupInFlight.values()].reduce((a, b) => a + b, 0);
      assert.equal(sumInFlight, leased);
      return { ready, leased, acked, dead, activeGroupsInFlight: groupInFlight.size };
    },
  };
}

function createRetryQueueMutant(cfg) {
  const o = createRetryQueueOracle(cfg);
  // Mutant forgets to decrement groupInFlight during reapTimeouts!
  let drift = 0;
  return {
    ...o,
    reapTimeouts(now) { const r = o.reapTimeouts(now); drift += r.requeued + r.deadLettered; return r; },
    queueStats() { const s = o.queueStats(); return { ...s, leased: s.leased + drift }; },
  };
}

// ----------------------------------------------------------------------------
// Engine 7: Tiered Subscription Seat-Pack & Rebinding Pool
// ----------------------------------------------------------------------------
const PACK_RANK = { basic: 1, pro: 2 };
const ROLE_SEATS = { member: 1, admin: 2 };

function createSeatPoolOracle() {
  let currentNow = 0;
  const packs = new Map(); // packId -> { packId, tier, total, used, expiresAt }
  const users = new Map(); // userId -> { userId, tier, role, status: 'active'|'suspended', allocs: Map(packId -> seats) }

  function eligiblePacksFor(userTier) {
    return [...packs.values()]
      .filter(p => PACK_RANK[p.tier] >= PACK_RANK[userTier] && p.total - p.used > 0)
      .sort((a, b) => PACK_RANK[a.tier] - PACK_RANK[b.tier] || a.expiresAt - b.expiresAt || (a.packId < b.packId ? -1 : 1));
  }

  function tryAllocate(userTier, needed) {
    const elig = eligiblePacksFor(userTier);
    const avail = elig.reduce((s, p) => s + (p.total - p.used), 0);
    if (avail < needed) return null;
    let rem = needed;
    const allocs = new Map();
    for (const p of elig) {
      if (rem === 0) break;
      const take = Math.min(rem, p.total - p.used);
      p.used += take;
      allocs.set(p.packId, take);
      rem -= take;
    }
    return allocs;
  }

  function rebalanceImpacted(removedPackIdSet) {
    // Any active user holding >= 1 seat on any removed pack tries to re-fill ONLY their missing seats in lexicographical userId ASC order; if unable, releases their remaining surviving seats and suspends!
    const impacted = [...users.values()]
      .filter(u => u.status === 'active' && [...u.allocs.keys()].some(pid => removedPackIdSet.has(pid)))
      .sort((a, b) => (a.userId < b.userId ? -1 : 1));

    let rebound = 0, suspended = 0;
    for (const u of impacted) {
      let lost = 0;
      for (const pid of [...u.allocs.keys()]) {
        if (removedPackIdSet.has(pid)) {
          lost += u.allocs.get(pid);
          u.allocs.delete(pid);
        }
      }
      const replacement = tryAllocate(u.tier, lost);
      if (replacement) {
        for (const [pid, cnt] of replacement.entries()) {
          u.allocs.set(pid, (u.allocs.get(pid) || 0) + cnt);
        }
        rebound++;
      } else {
        for (const [pid, cnt] of u.allocs.entries()) {
          packs.get(pid).used -= cnt;
        }
        u.allocs.clear();
        u.status = 'suspended';
        suspended++;
      }
    }
    return { rebound, suspended };
  }

  return {
    addPack(packId, tier, seats, expiresAt) {
      if (packs.has(packId) || !(tier in PACK_RANK) || !Number.isInteger(seats) || seats <= 0 || !Number.isInteger(expiresAt) || expiresAt <= currentNow) {
        throw new Error('bad pack');
      }
      packs.set(packId, { packId, tier, total: seats, used: 0, expiresAt });
      return { packId, seats };
    },
    assignUser(userId, tier, role) {
      if (!(tier in PACK_RANK) || !(role in ROLE_SEATS)) throw new Error('bad user');
      const existing = users.get(userId);
      if (existing && existing.status === 'active') throw new Error('already active');
      const need = ROLE_SEATS[role];
      const allocs = tryAllocate(tier, need);
      if (!allocs) throw new Error('insufficient seats');
      users.set(userId, { userId, tier, role, status: 'active', allocs });
      return { userId, seatsUsed: need };
    },
    updateUser(userId, newTier, newRole) {
      const u = users.get(userId);
      if (!u || u.status !== 'active' || !(newTier in PACK_RANK) || !(newRole in ROLE_SEATS)) throw new Error('bad update');
      // Release old seats tentatively, attempt clean allocation under new (newTier, newRole), rollback on failure!
      const snapshot = new Map(u.allocs);
      for (const [pid, cnt] of snapshot.entries()) packs.get(pid).used -= cnt;
      const nextAllocs = tryAllocate(newTier, ROLE_SEATS[newRole]);
      if (!nextAllocs) {
        for (const [pid, cnt] of snapshot.entries()) packs.get(pid).used += cnt;
        throw new Error('insufficient seats for update');
      }
      u.tier = newTier;
      u.role = newRole;
      u.allocs = nextAllocs;
      return { userId, seatsUsed: ROLE_SEATS[newRole] };
    },
    unassignUser(userId) {
      const u = users.get(userId);
      if (!u) throw new Error('no user');
      let freed = 0;
      for (const [pid, cnt] of u.allocs.entries()) {
        packs.get(pid).used -= cnt;
        freed += cnt;
      }
      users.delete(userId);
      return { userId, freedSeats: freed };
    },
    revokeOrExpirePacks(now, specificPackId = null) {
      if (!Number.isInteger(now) || now < currentNow) throw new Error('bad clock');
      if (specificPackId !== null && !packs.has(specificPackId)) throw new Error('unknown packId');
      currentNow = now;
      const removed = new Set();
      if (specificPackId !== null) removed.add(specificPackId);
      for (const p of packs.values()) {
        if (p.expiresAt <= currentNow) removed.add(p.packId);
      }
      for (const pid of removed) packs.delete(pid);
      const { rebound, suspended } = removed.size > 0 ? rebalanceImpacted(removed) : { rebound: 0, suspended: 0 };
      return { removedPacks: removed.size, reboundUsers: rebound, suspendedUsers: suspended };
    },
    poolSummary() {
      let totalCapacity = 0, usedSeats = 0;
      for (const p of packs.values()) {
        totalCapacity += p.total;
        usedSeats += p.used;
      }
      let activeUsers = 0, suspendedUsers = 0;
      for (const u of users.values()) {
        if (u.status === 'active') activeUsers++;
        else suspendedUsers++;
      }
      return { totalCapacity, usedSeats, freeSeats: totalCapacity - usedSeats, activeUsers, suspendedUsers, activePacks: packs.size };
    },
  };
}

function createSeatPoolMutant() {
  const o = createSeatPoolOracle();
  // Mutant fails rollback atomicity when updateUser fails!
  return {
    ...o,
    updateUser(u, nt, nr) {
      try {
        return o.updateUser(u, nt, nr);
      } catch (e) {
        o.unassignUser(u); // BUG: loses user's original seats when upgrade fails!
        throw e;
      }
    },
  };
}

// ----------------------------------------------------------------------------
// Engine 8: Bidirectional Document, Unique-Alias, and Inverted-Tag Index
// ----------------------------------------------------------------------------
function createAliasTagOracle() {
  const docs = new Map(); // docId -> Set(tag)
  const aliasToDoc = new Map(); // alias -> docId
  const docToAliases = new Map(); // docId -> Set(alias)
  const tagToDocs = new Map(); // tag -> Set(docId)

  const normTag = t => {
    if (typeof t !== 'string' || !t.trim()) throw new Error('bad tag');
    return t.trim().toLowerCase();
  };

  function resolveDoc(idOrAlias) {
    if (docs.has(idOrAlias)) return idOrAlias;
    if (aliasToDoc.has(idOrAlias)) return aliasToDoc.get(idOrAlias);
    return null;
  }

  function addTagPosting(docId, tag) {
    docs.get(docId).add(tag);
    if (!tagToDocs.has(tag)) tagToDocs.set(tag, new Set());
    tagToDocs.get(tag).add(docId);
  }

  function removeTagPosting(docId, tag) {
    docs.get(docId).delete(tag);
    const s = tagToDocs.get(tag);
    if (s) {
      s.delete(docId);
      if (s.size === 0) tagToDocs.delete(tag);
    }
  }

  return {
    putDoc(docId, tags) {
      if (typeof docId !== 'string' || !docId || aliasToDoc.has(docId) || !Array.isArray(tags)) {
        throw new Error('invalid docId or tags');
      }
      const cleanTags = new Set(tags.map(normTag));
      if (!docs.has(docId)) {
        docs.set(docId, new Set());
        docToAliases.set(docId, new Set());
      } else {
        for (const oldTag of [...docs.get(docId)]) {
          if (!cleanTags.has(oldTag)) removeTagPosting(docId, oldTag);
        }
      }
      for (const t of cleanTags) addTagPosting(docId, t);
      return { docId, tagCount: docs.get(docId).size };
    },
    bindAlias(alias, targetIdOrAlias) {
      if (typeof alias !== 'string' || !alias || docs.has(alias)) throw new Error('alias collides with docId');
      const targetDoc = resolveDoc(targetIdOrAlias);
      if (!targetDoc) throw new Error('unknown target');
      if (aliasToDoc.has(alias)) {
        if (aliasToDoc.get(alias) === targetDoc) return { alias, docId: targetDoc };
        throw new Error('alias bound elsewhere');
      }
      aliasToDoc.set(alias, targetDoc);
      docToAliases.get(targetDoc).add(alias);
      return { alias, docId: targetDoc };
    },
    retag(idOrAlias, addTags = [], removeTags = []) {
      const docId = resolveDoc(idOrAlias);
      if (!docId || !Array.isArray(addTags) || !Array.isArray(removeTags)) throw new Error('bad retag');
      const toAdd = addTags.map(normTag);
      const toRem = removeTags.map(normTag);
      for (const t of toAdd) addTagPosting(docId, t);
      for (const t of toRem) removeTagPosting(docId, t);
      return { docId, tagCount: docs.get(docId).size };
    },
    mergeInto(sourceIdOrAlias, targetIdOrAlias) {
      const src = resolveDoc(sourceIdOrAlias);
      const dst = resolveDoc(targetIdOrAlias);
      if (!src || !dst || src === dst) throw new Error('invalid merge');
      for (const t of [...docs.get(src)]) {
        removeTagPosting(src, t);
        addTagPosting(dst, t);
      }
      for (const al of docToAliases.get(src)) {
        aliasToDoc.set(al, dst);
        docToAliases.get(dst).add(al);
      }
      // Also convert `src` primary ID itself into an alias pointing to `dst`!
      docs.delete(src);
      docToAliases.delete(src);
      aliasToDoc.set(src, dst);
      docToAliases.get(dst).add(src);
      return { targetDocId: dst, tagCount: docs.get(dst).size, aliasCount: docToAliases.get(dst).size };
    },
    deleteDoc(idOrAlias) {
      const docId = resolveDoc(idOrAlias);
      if (!docId) throw new Error('unknown doc');
      const removedAliases = docToAliases.get(docId).size;
      for (const al of docToAliases.get(docId)) aliasToDoc.delete(al);
      for (const t of [...docs.get(docId)]) removeTagPosting(docId, t);
      docs.delete(docId);
      docToAliases.delete(docId);
      return { deletedDocId: docId, removedAliases };
    },
    queryTag(tag) {
      const nt = normTag(tag);
      const s = tagToDocs.get(nt);
      return s ? [...s].sort() : [];
    },
    indexStats() {
      let totalPostings = 0;
      for (const s of tagToDocs.values()) totalPostings += s.size;
      return { docs: docs.size, aliases: aliasToDoc.size, distinctTags: tagToDocs.size, totalPostings };
    },
  };
}

function createAliasTagMutant() {
  const o = createAliasTagOracle();
  // Mutant double-counts shared tag postings after mergeInto!
  let extra = 0;
  return {
    ...o,
    mergeInto(s, t) { extra++; return o.mergeInto(s, t); },
    indexStats() { const st = o.indexStats(); return { ...st, totalPostings: st.totalPostings + extra }; },
  };
}

// ============================================================================
// Task Definitions & 40-Sequence Deterministic Adversarial + Random Oracles
// ============================================================================
export const ENGINES = [
  // 1. escrow-orderbook
  {
    id: 'escrow-orderbook',
    createOracle: createOrderbookOracle,
    createSilentDriftMutant: createOrderbookMutant,
    spec: `Implement \`createEngine()\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a single-asset limit order book with user cash and share escrow locking. Active \`orderId\`s must be unique among currently resting orders (an \`orderId\` that filled completely or was cancelled is no longer active and may be reused). Any invalid or infeasible call must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`fund(user, cashDelta, sharesDelta)\` -> \`{ cashAvail, sharesAvail }\` (integers; positive deposits, negative withdraws from available balances; resulting \`cashAvail >= 0\` and \`sharesAvail >= 0\`).
- \`placeOrder(orderId, user, side, price, qty)\` -> \`{ orderId, filled, restingQty, cashTraded }\` (\`side\` in \`['buy', 'sell']\`, positive integers \`price, qty\`; locks \`price * qty\` cash for \`'buy'\` or \`qty\` shares for \`'sell'\` from \`user\`'s available balance into locked escrow, then matches immediately against resting opposite-side orders—even same user—ordered by best price (lowest ask \`<= buyPrice\`, highest bid \`>= sellPrice\`) then FIFO priority. Each trade executes at the **resting maker order's price**—refunding any buyer surplus locked cash \`tradeQty * (buyPrice - makerPrice)\` back to the buyer's \`cashAvail\`. Unfilled \`restingQty > 0\` rests on the book).
- \`amendOrder(orderId, newPrice, newQty)\` -> \`{ orderId, filled, restingQty, cashTraded }\` (updates a currently resting order to positive integers \`newPrice, newQty\`; adjusts locked escrow against available balance; resets FIFO priority to latest iff \`newPrice !== oldPrice || newQty > oldRemainingQty\`; immediately matches if \`newPrice\` crosses resting opposite orders).
- \`cancelOrder(orderId)\` -> \`{ orderId, releasedQty }\` (removes a resting order and releases its remaining locked cash or shares back to available balance).
- \`walletView(user)\` -> \`{ cashAvail, cashLocked, sharesAvail, sharesLocked }\`.
- \`bookStats()\` -> \`{ bestBid, bestAsk, restingOrders, totalCash, totalShares }\` (\`bestBid\`/\`bestAsk\` are \`null\` when that side is empty; \`totalCash\` and \`totalShares\` sum \`avail + locked\` across all users).`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(cleanVal(e.fund('u1', 1000, 0)), { cashAvail: 1000, sharesAvail: 0 });
      assert.deepEqual(cleanVal(e.fund('u2', 0, 10)), { cashAvail: 0, sharesAvail: 10 });
      assert.deepEqual(cleanVal(e.placeOrder('o1', 'u2', 'sell', 50, 4)), { orderId: 'o1', filled: 0, restingQty: 4, cashTraded: 0 });
      assert.deepEqual(cleanVal(e.placeOrder('o2', 'u1', 'buy', 50, 4)), { orderId: 'o2', filled: 4, restingQty: 0, cashTraded: 200 });
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [];
      seqs.push([
        e => e.fund('b1', 2000, 5),
        e => e.fund('s1', 500, 20),
        e => e.placeOrder('o1', 's1', 'sell', 90, 5),
        e => e.placeOrder('o2', 's1', 'sell', 100, 5),
        e => e.placeOrder('o3', 'b1', 'buy', 110, 7), // fills 5@90 + 2@100 = 650, refunds 7*110 - 650 = 120 to cashAvail!
        e => e.walletView('b1'),
        e => e.amendOrder('o2', 95, 10), // delta +7 shares from s1 avail
        e => e.placeOrder('o4', 'b1', 'buy', 92, 6), // rests at 92
        e => e.amendOrder('o4', 96, 8), // crosses o2@95 for 8 shares! refunds 8*(96-95)=8!
        e => e.walletView('b1'),
        e => e.cancelOrder('o2'),
        e => e.walletView('s1'),
      ]);
      for (let s = 1; s < 40; s++) {
        const rng = createRng(11003 + s * 59);
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const u = 'u' + Math.floor(rng() * 3);
          const oid = 'o' + Math.floor(rng() * 6);
          const side = rng() < 0.5 ? 'buy' : 'sell';
          const price = 10 + Math.floor(rng() * 25);
          const qty = 1 + Math.floor(rng() * 8);
          if (r < 0.22) {
            const cd = (rng() < 0.75 ? 1 : -1) * (50 + Math.floor(rng() * 400));
            const sd = (rng() < 0.75 ? 1 : -1) * (2 + Math.floor(rng() * 12));
            steps.push(e => e.fund(u, cd, sd));
          } else if (r < 0.58) {
            steps.push(e => e.placeOrder(oid, u, side, price, qty));
          } else if (r < 0.78) {
            steps.push(e => e.amendOrder(oid, price, qty));
          } else if (r < 0.92) {
            steps.push(e => e.cancelOrder(oid));
          } else {
            steps.push(e => e.walletView(u));
          }
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createOrderbookOracle, createCandidate, cfgs, i => seqs[i], 'bookStats');
    },
  },

  // 2. arena-quota-allocator
  {
    id: 'arena-quota-allocator',
    createOracle: createArenaOracle,
    createSilentDriftMutant: createArenaMutant,
    spec: `Implement \`createEngine({ arenaSize, maxBytesPerTenant })\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a contiguous byte arena \`[0, arenaSize)\` (\`arenaSize >= 1\`) using first-fit lowest-offset free-segment allocation, immediate adjacent free-segment coalescing, and a per-tenant quota \`maxBytesPerTenant >= 1\`. Active \`blockId\`s are unique among currently allocated blocks (freed IDs may be reused). Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`alloc(blockId, tenant, size)\` -> \`{ blockId, offset, size }\` (positive integer \`size\`; picks the lowest-offset free segment with \`seg.size >= size\`, splitting any remainder at \`offset + size\`).
- \`free(blockId)\` -> \`{ freedBytes, freeSegments }\` (frees \`blockId\`, coalesces touching free segments, and returns freed size plus resulting free-segment count).
- \`resize(blockId, newSize)\` -> \`{ blockId, offset, size: newSize, relocated }\` (positive integer \`newSize\`; if \`newSize === size\`, returns \`relocated: false\`; if \`newSize < size\`, frees and coalesces the trailing \`size - newSize\` bytes in place with \`relocated: false\`; if \`newSize > size\`, first checks tenant quota for \`+delta\`, then expands in place (\`relocated: false\`) if an immediately adjacent free segment at \`offset + size\` has \`>= delta\` bytes, otherwise allocates a separate first-fit free segment of \`newSize\` before freeing/coalescing the old block with \`relocated: true\`—throwing atomically if neither fits).
- \`transferTenant(blockId, newTenant)\` -> \`{ blockId, tenant: newTenant }\` (reassigns ownership of \`blockId\` to \`newTenant\` respecting \`maxBytesPerTenant\`; self-transfer \`newTenant === currentTenant\` is a valid no-op even at full quota).
- \`arenaStats()\` -> \`{ allocatedBytes, freeBytes, largestFree, freeSegments, activeBlocks, activeTenants }\` (\`activeTenants\` = distinct tenants holding \`> 0\` allocated bytes).`,
    smokeCheck(ce) {
      const e = ce({ arenaSize: 100, maxBytesPerTenant: 80 });
      assert.deepEqual(cleanVal(e.alloc('b1', 't1', 30)), { blockId: 'b1', offset: 0, size: 30 });
      assert.deepEqual(cleanVal(e.alloc('b2', 't1', 20)), { blockId: 'b2', offset: 30, size: 20 });
      assert.deepEqual(cleanVal(e.free('b1')), { freedBytes: 30, freeSegments: 2 });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ arenaSize: 60, maxBytesPerTenant: 40 }];
      const seqs = [[
        e => e.alloc('b1', 't1', 20),
        e => e.alloc('b2', 't2', 20),
        e => e.alloc('b3', 't1', 20), // t1 at 40/40 full quota, arena 60/60 full
        e => e.transferTenant('b1', 't1'), // self-transfer at full quota MUST succeed!
        e => e.free('b2'), // free [20, 40)
        e => e.resize('b1', 15), // shrinks [0,15), coalesces [15,20)+[20,40)=[15,40)!
        e => e.resize('b1', 20), // grows in-place into [15,40) -> [0,20), relocated: false!
        e => e.resize('b3', 25), // b3 at [40,60) has no right free neighbor, t1 at 40 -> quota throw!
        e => e.transferTenant('b3', 't2'), // t2 now 20, t1 now 20
        e => e.resize('b3', 25), // relocates b3 into [20,45)? Wait: [20,40) only has 20 < 25 -> OOM throw atomically!
        e => e.resize('b1', 10), // frees [10,20) -> coalesces [10,40) (size 30)!
        e => e.resize('b3', 25), // relocates b3 into [10,35) and frees [40,60) -> coalesces [35,60)!
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(12007 + s * 61);
        cfgs.push({ arenaSize: 50 + Math.floor(rng() * 70), maxBytesPerTenant: 35 + Math.floor(rng() * 45) });
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const bid = 'b' + Math.floor(rng() * 6);
          const t = 't' + Math.floor(rng() * 3);
          const sz = 4 + Math.floor(rng() * 28);
          if (r < 0.34) steps.push(e => e.alloc(bid, t, sz));
          else if (r < 0.54) steps.push(e => e.free(bid));
          else if (r < 0.80) steps.push(e => e.resize(bid, sz));
          else steps.push(e => e.transferTenant(bid, t));
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createArenaOracle, createCandidate, cfgs, i => seqs[i], 'arenaStats');
    },
  },

  // 3. tiered-pin-cache
  {
    id: 'tiered-pin-cache',
    createOracle: createTieredCacheOracle,
    createSilentDriftMutant: createTieredCacheMutant,
    spec: `Implement \`createEngine({ hotCap, warmCap })\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a two-tier (\`hot\` and \`warm\`) byte-bounded LRU cache (\`hotCap >= 0\`, \`warmCap >= 0\`) supporting boolean item pinning. Pinned items may never be demoted from \`hot\` or evicted from \`warm\`. Within each tier, recency order runs from LRU (oldest) to MRU (newest); demoting items from \`hot\` inserts them at MRU of \`warm\` in the order they were demoted, and any excess unpinned \`warm\` bytes are evicted from \`warm\` in LRU-first order (including newly demoted items if \`warm\` has no older unpinned items). Any invalid or infeasible call must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`put(key, bytes)\` -> \`{ tier: 'hot', demoted, evicted }\` (non-empty string \`key\`, positive integer \`bytes <= hotCap\`; inserts \`key\` as MRU of \`hot\`—or updates existing \`key\` from \`hot\` or \`warm\` into MRU of \`hot\` while preserving its \`pinned\` flag—demoting the minimum number of LRU unpinned \`hot\` items to fit \`hotCap\`, and evicting the minimum number of LRU unpinned \`warm\` items to fit \`warmCap\`; \`demoted\` counts items that moved from \`hot\` and survived in \`warm\`, and \`evicted\` counts items evicted out of the cache).
- \`get(key)\` -> \`{ hit, tier, bytes }\` (if missing, \`{ hit: false, tier: null, bytes: 0 }\`; if in \`hot\`, refreshes MRU in \`hot\`; if in \`warm\`, promotes to MRU of \`hot\` by cascading unpinned demotions/evictions if feasible, OR if pinned constraints / \`bytes > hotCap\` prevent entering \`hot\`, keeps \`key\` in \`warm\` refreshed to \`warm\` MRU and returns \`{ hit: true, tier: 'warm', bytes }\`).
- \`setPin(key, pinned)\` -> \`{ key, pinned }\` (sets boolean \`pinned\` on an existing cached \`key\` without changing its tier or LRU position).
- \`remove(key)\` -> \`{ removedBytes }\` (removes an existing cached \`key\`—pinned or unpinned—from whichever tier holds it).
- \`resizeTiers(newHotCap, newWarmCap)\` -> \`{ hotBytes, warmBytes }\` (non-negative integers; cascades unpinned demotions from \`hot\` and unpinned evictions from \`warm\` to satisfy new caps, throwing atomically if pinned items prevent fitting).
- \`cacheStats()\` -> \`{ hotBytes, warmBytes, hotItems, warmItems, pinnedCount }\`.`,
    smokeCheck(ce) {
      const e = ce({ hotCap: 10, warmCap: 10 });
      assert.deepEqual(cleanVal(e.put('a', 6)), { tier: 'hot', demoted: 0, evicted: 0 });
      assert.deepEqual(cleanVal(e.put('b', 6)), { tier: 'hot', demoted: 1, evicted: 0 });
      assert.deepEqual(cleanVal(e.get('a')), { hit: true, tier: 'hot', bytes: 6 });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ hotCap: 10, warmCap: 10 }];
      const seqs = [[
        e => e.put('a', 6),
        e => e.setPin('a', true),
        e => e.setPin('a', true), // idempotent pin!
        e => e.put('b', 6), // cannot demote pinned 'a' (6+6>10) -> throw atomically!
        e => e.put('b', 4), // fits hot (6+4=10)
        e => e.put('c', 4), // demotes 'b' to warm!
        e => e.setPin('b', true), // 'b' pinned in warm (4/10)
        e => e.get('b'), // 'a' pinned in hot(6), 'c' unpinned(4) -> demotes 'c'(4) to warm(4) as 'b'(4) promotes to hot!
        e => e.resizeTiers(8, 4), // 'a'(6)+'b'(4)=10 ALL PINNED in hot > 8 -> throw atomically!
        e => e.setPin('a', false),
        e => e.resizeTiers(6, 4), // demotes 'a'(6) -> exceeds warm(4+6>4), evicts 'c'(4), still 'a'(6)>4 -> evicts 'a'(6) too!
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(13009 + s * 67);
        cfgs.push({ hotCap: 12 + Math.floor(rng() * 14), warmCap: 8 + Math.floor(rng() * 16) });
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const key = 'k' + Math.floor(rng() * 7);
          if (r < 0.38) {
            const b = 2 + Math.floor(rng() * 12);
            steps.push(e => e.put(key, b));
          } else if (r < 0.60) {
            steps.push(e => e.get(key));
          } else if (r < 0.76) {
            const pin = rng() < 0.5;
            steps.push(e => e.setPin(key, pin));
          } else if (r < 0.88) {
            steps.push(e => e.remove(key));
          } else {
            const hc = 8 + Math.floor(rng() * 18);
            const wc = 6 + Math.floor(rng() * 18);
            steps.push(e => e.resizeTiers(hc, wc));
          }
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createTieredCacheOracle, createCandidate, cfgs, i => seqs[i], 'cacheStats');
    },
  },

  // 4. shared-lock-waitgraph
  {
    id: 'shared-lock-waitgraph',
    createOracle: createLockGraphOracle,
    createSilentDriftMutant: createLockGraphMutant,
    spec: `Implement \`createEngine()\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a multi-unit shared/exclusive lock manager with strict FIFO waiter queues and cycle-based deadlock rejection. Active \`reqId\`s are unique among currently held or queued requests (released/cancelled \`reqId\`s may be reused). A transaction \`txId\` may have at most one active (held or queued) request per resource at a time. Invalid or deadlocking calls must throw an \`Error\` atomically without mutating state.

Rules & methods:
- \`defineResource(resId, capacity)\` -> \`{ resId, capacity }\` (unique \`resId\`, positive integer \`capacity\`).
- \`requestLock(reqId, txId, resId, mode, units = 1)\` -> \`{ reqId, status, units: effectiveUnits }\`:
  - \`mode\` is \`'S'\` (uses integer \`1 <= units <= capacity\`) or \`'X'\` (always uses \`effectiveUnits = capacity\` regardless of \`units\` argument).
  - Compatible with current holders of \`resId\` iff: for \`'X'\`, \`usedUnits === 0\`; for \`'S'\`, no current holder on \`resId\` has \`mode === 'X'\` and \`usedUnits + effectiveUnits <= capacity\`.
  - Granted immediately (\`status: 'granted'\`) iff \`resId\`'s waiter queue is **empty** and the request is compatible.
  - Otherwise it must wait (\`status: 'queued'\`): before enqueueing, construct the directed wait-for graph where every queued waiter \`W\` on any resource waits on all current holders of that resource AND all waiters queued ahead of \`W\` on that resource; if enqueueing \`txId\` at the tail of \`resId\`'s queue creates a directed cycle involving \`txId\`, throw a deadlock \`Error\`!
- \`releaseLock(reqId)\` -> \`{ releasedUnits, promoted }\` (releases a currently \`'granted'\` held \`reqId\`, then repeatedly promotes the head of \`resId\`'s FIFO queue while compatible; returns count of promoted waiters).
- \`cancelWait(reqId)\` -> \`{ cancelled: reqId, promoted }\` (removes a currently \`'queued'\` \`reqId\` from its queue, then repeatedly promotes the head of \`resId\`'s FIFO queue while compatible).
- \`lockStats()\` -> \`{ resources, heldLocks, queuedRequests, totalAllocatedUnits }\`.`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(cleanVal(e.defineResource('R1', 4)), { resId: 'R1', capacity: 4 });
      assert.deepEqual(cleanVal(e.requestLock('q1', 't1', 'R1', 'S', 2)), { reqId: 'q1', status: 'granted', units: 2 });
      assert.deepEqual(cleanVal(e.releaseLock('q1')), { releasedUnits: 2, promoted: 0 });
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [[
        e => e.defineResource('R1', 4),
        e => e.defineResource('R2', 2),
        e => e.requestLock('q1', 't1', 'R1', 'S', 2), // granted (2/4)
        e => e.requestLock('q2', 't2', 'R2', 'X', 1), // granted (2/2)
        e => e.requestLock('q3', 't1', 'R2', 'S', 1), // queued (t1 -> t2)
        e => e.requestLock('q4', 't2', 'R1', 'X', 1), // t2 -> t1 -> t2 DEADLOCK -> throw!
        e => e.requestLock('q4', 't3', 'R1', 'X', 1), // queued behind t1 on R1
        e => e.requestLock('q5', 't4', 'R1', 'S', 2), // fits 2/4 capacity, BUT queue non-empty (t3 X ahead) -> MUST queue!
        e => e.cancelWait('q4'), // t3 X cancelled -> head is now q5 (t4 S 2), compatible with t1 S 2 -> PROMOTES q5!
        e => e.releaseLock('q2'), // promotes q3 (t1 S 1 on R2)
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(14011 + s * 71);
        const c0 = 2 + Math.floor(rng() * 3);
        const c1 = 2 + Math.floor(rng() * 3);
        const c2 = 1 + Math.floor(rng() * 3);
        const steps = [
          e => e.defineResource('R0', c0),
          e => e.defineResource('R1', c1),
          e => e.defineResource('R2', c2),
        ];
        for (let k = 0; k < 26; k++) {
          const r = rng();
          const qid = 'q' + Math.floor(rng() * 8);
          const tx = 't' + Math.floor(rng() * 5);
          const res = 'R' + Math.floor(rng() * 3);
          const mode = rng() < 0.65 ? 'S' : 'X';
          const units = 1 + Math.floor(rng() * 4);
          if (r < 0.56) steps.push(e => e.requestLock(qid, tx, res, mode, units));
          else if (r < 0.80) steps.push(e => e.releaseLock(qid));
          else steps.push(e => e.cancelWait(qid));
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createLockGraphOracle, createCandidate, cfgs, i => seqs[i], 'lockStats');
    },
  },

  // 5. org-budget-tree
  {
    id: 'org-budget-tree',
    createOracle: createOrgBudgetOracle,
    createSilentDriftMutant: createOrgBudgetMutant,
    spec: `Implement \`createEngine({ rootBudget })\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a rooted organizational budget tree initialized with department \`'root'\` holding \`unallocated = rootBudget >= 0\`, \`reserved = 0\`, \`spent = 0\`. Department IDs are permanent once created; \`resId\`s are unique among currently open (unsettled) expense reservations. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`createDept(deptId, parentId, initialAllocation = 0)\` -> \`{ deptId, unallocated: initialAllocation }\` (new \`deptId\`, existing \`parentId\`, non-negative integer \`initialAllocation <= parent.unallocated\` deducted from \`parent.unallocated\`).
- \`transferBudget(fromDept, toDept, amount)\` -> \`{ fromUnallocated, toUnallocated }\` (positive integer \`amount <= from.unallocated\`; permitted ONLY when \`fromDept\` is the direct parent of \`toDept\` OR \`toDept\` is the direct parent of \`fromDept\`).
- \`reserveExpense(resId, deptId, amount)\` -> \`{ resId, reserved: amount }\` (unique open \`resId\`, positive integer \`amount <= dept.unallocated\`; moves \`amount\` from \`dept.unallocated\` to \`dept.reserved\`).
- \`settleExpense(resId, actualSpent)\` -> \`{ spent: actualSpent, refunded }\` (open \`resId\`, integer \`0 <= actualSpent <= reservation.amount\`; moves \`actualSpent\` to \`dept.spent\`, refunds \`reservation.amount - actualSpent\` to \`dept.unallocated\`, and closes \`resId\`).
- \`reparentDept(deptId, newParentId)\` -> \`{ deptId, newParentId, movedSubtreeTotal }\` (existing \`deptId !== 'root'\` and existing \`newParentId\` not inside \`deptId\`'s subtree; moves \`deptId\` and all its descendants under \`newParentId\`).
- \`deptView(deptId = 'root')\` -> \`{ ownUnallocated, ownReserved, ownSpent, subtreeTotal, openReservations }\` (\`subtreeTotal\` = sum of \`unallocated + reserved + spent\` across \`deptId\` and all its descendants; \`openReservations\` = global count of open unsettled reservations).`,
    smokeCheck(ce) {
      const e = ce({ rootBudget: 1000 });
      assert.deepEqual(cleanVal(e.createDept('eng', 'root', 400)), { deptId: 'eng', unallocated: 400 });
      assert.deepEqual(cleanVal(e.reserveExpense('r1', 'eng', 150)), { resId: 'r1', reserved: 150 });
      assert.deepEqual(cleanVal(e.settleExpense('r1', 120)), { spent: 120, refunded: 30 });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ rootBudget: 1000 }];
      const seqs = [[
        e => e.createDept('a', 'root', 500),
        e => e.createDept('b', 'a', 200),
        e => e.createDept('c', 'root', 300),
        e => e.transferBudget('b', 'root', 50), // not direct parent-child -> throw!
        e => e.transferBudget('b', 'a', 50), // direct child->parent -> ok!
        e => e.reserveExpense('r1', 'b', 100),
        e => e.reparentDept('a', 'b'), // cycle -> throw!
        e => e.reparentDept('a', 'c'), // moves a+b under c!
        e => e.deptView('c'),
        e => e.settleExpense('r1', 60),
        e => e.deptView('c'),
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(15013 + s * 73);
        cfgs.push({ rootBudget: 800 + Math.floor(rng() * 1200) });
        const names = ['root', 'd1', 'd2', 'd3', 'd4'];
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const d1 = names[Math.floor(rng() * names.length)];
          const d2 = names[Math.floor(rng() * names.length)];
          const rid = 'r' + Math.floor(rng() * 6);
          const amt = 10 + Math.floor(rng() * 200);
          if (r < 0.24) steps.push(e => e.createDept(d1, d2, amt));
          else if (r < 0.44) steps.push(e => e.transferBudget(d1, d2, amt));
          else if (r < 0.64) steps.push(e => e.reserveExpense(rid, d1, amt));
          else if (r < 0.80) steps.push(e => e.settleExpense(rid, Math.floor(rng() * 220)));
          else if (r < 0.92) steps.push(e => e.reparentDept(d1, d2));
          else steps.push(e => e.deptView(d1));
        }
        // Fix: hoist the settleExpense random integer out of closure!
        seqs.push(steps);
      }
      // Rebuild seqs[1..39] with 100% hoisted rng calls!
      seqs.length = 1;
      for (let s = 1; s < 40; s++) {
        const rng = createRng(15013 + s * 73);
        const names = ['root', 'd1', 'd2', 'd3', 'd4'];
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const d1 = names[Math.floor(rng() * names.length)];
          const d2 = names[Math.floor(rng() * names.length)];
          const rid = 'r' + Math.floor(rng() * 6);
          const amt = 10 + Math.floor(rng() * 200);
          const spend = Math.floor(rng() * 220);
          if (r < 0.24) steps.push(e => e.createDept(d1, d2, amt));
          else if (r < 0.44) steps.push(e => e.transferBudget(d1, d2, amt));
          else if (r < 0.64) steps.push(e => e.reserveExpense(rid, d1, amt));
          else if (r < 0.80) steps.push(e => e.settleExpense(rid, spend));
          else if (r < 0.92) steps.push(e => e.reparentDept(d1, d2));
          else steps.push(e => e.deptView(d1));
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createOrgBudgetOracle, createCandidate, cfgs, i => seqs[i], 'deptView');
    },
  },

  // 6. visibility-retry-queue
  {
    id: 'visibility-retry-queue',
    createOracle: createRetryQueueOracle,
    createSilentDriftMutant: createRetryQueueMutant,
    spec: `Implement \`createEngine({ maxInFlightPerGroup, maxAttempts })\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a group-throttled visibility-timeout job queue (\`maxInFlightPerGroup >= 1\`, \`maxAttempts >= 1\`). Each job record transitions through states \`'ready'\`, \`'leased'\`, \`'acked'\`, or \`'dead'\`. Enqueueing a \`jobId\` is permitted iff no job with that \`jobId\` is currently \`'ready'\` or \`'leased'\` (a \`jobId\` that reached \`'acked'\` or \`'dead'\` may be re-enqueued as a brand-new job record resetting attempts to \`0\`). Lease tokens are globally monotonic integers \`1, 2, 3, ...\` across the engine. Invalid calls or stale lease tokens must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`enqueue(jobId, groupId, priority = 0)\` -> \`{ jobId, state: 'ready' }\` (integer \`priority\`; assigns a fresh FIFO arrival sequence number).
- \`leaseNext(groupId, now, leaseMs)\` -> \`{ jobId, leaseToken, attempt, expiresAt }\` or \`null\` (integers \`now\`, \`leaseMs > 0\`; if \`groupId\` already has \`>= maxInFlightPerGroup\` leased jobs or no \`'ready'\` jobs, returns \`null\`; otherwise leases the \`'ready'\` job in \`groupId\` with highest \`priority\` then oldest FIFO sequence, increments its \`attempt\`, issues next \`leaseToken\`, and sets \`expiresAt = now + leaseMs\`).
- \`ack(jobId, leaseToken)\` -> \`{ jobId, state: 'acked' }\` (requires \`jobId\` to be currently \`'leased'\` with matching active \`leaseToken\`; marks \`'acked'\` and frees 1 in-flight slot for its group).
- \`nack(jobId, leaseToken)\` -> \`{ jobId, state }\` (requires \`jobId\` to be currently \`'leased'\` with matching active \`leaseToken\`; frees 1 in-flight slot; transitions to \`'dead'\` if \`attempts >= maxAttempts\`, else returns to \`'ready'\` with a fresh newest FIFO sequence number).
- \`reapTimeouts(now)\` -> \`{ requeued, deadLettered }\` (integer \`now\`; processes all currently \`'leased'\` jobs having \`expiresAt <= now\` ordered by \`(expiresAt ASC, leaseToken ASC)\`, invalidating their lease tokens, freeing their group in-flight slots, and transitioning each to \`'dead'\` if \`attempts >= maxAttempts\` else \`'ready'\` with a fresh newest FIFO sequence).
- \`queueStats()\` -> \`{ ready, leased, acked, dead, activeGroupsInFlight }\` (counts across latest record of each \`jobId\`, plus count of distinct groups currently having \`>= 1\` leased job).`,
    smokeCheck(ce) {
      const e = ce({ maxInFlightPerGroup: 1, maxAttempts: 2 });
      assert.deepEqual(cleanVal(e.enqueue('j1', 'g1', 5)), { jobId: 'j1', state: 'ready' });
      assert.deepEqual(cleanVal(e.leaseNext('g1', 10, 30)), { jobId: 'j1', leaseToken: 1, attempt: 1, expiresAt: 40 });
      assert.deepEqual(cleanVal(e.ack('j1', 1)), { jobId: 'j1', state: 'acked' });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ maxInFlightPerGroup: 1, maxAttempts: 2 }];
      const seqs = [[
        e => e.enqueue('j1', 'g1', 1),
        e => e.enqueue('j2', 'g1', 1),
        e => e.leaseNext('g1', 0, 10), // token 1 on j1, g1 at cap 1
        e => e.leaseNext('g1', 2, 10), // cap full -> null
        e => e.reapTimeouts(10), // j1 expires -> back to ready behind j2! g1 inFlight -> 0!
        e => e.ack('j1', 1), // STALE token 1 -> must throw without decrementing inFlight below 0!
        e => e.leaseNext('g1', 11, 10), // must lease j2 (older FIFO than requeued j1!), token 2
        e => e.nack('j2', 2), // j2 attempt 1 < 2 -> ready
        e => e.leaseNext('g1', 12, 10), // j1 leased, attempt 2, token 3
        e => e.reapTimeouts(25), // j1 attempt 2 >= 2 -> deadLettered!
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(16001 + s * 79);
        cfgs.push({ maxInFlightPerGroup: 1 + Math.floor(rng() * 2), maxAttempts: 1 + Math.floor(rng() * 3) });
        let now = 0;
        const steps = [];
        for (let k = 0; k < 30; k++) {
          const r = rng();
          const jid = 'j' + Math.floor(rng() * 6);
          const gid = 'g' + Math.floor(rng() * 3);
          const prio = Math.floor(rng() * 4);
          const tok = 1 + Math.floor(rng() * 14);
          const lms = 5 + Math.floor(rng() * 15);
          if (r < 0.30) steps.push(e => e.enqueue(jid, gid, prio));
          else if (r < 0.56) {
            const snap = now;
            steps.push(e => e.leaseNext(gid, snap, lms));
          } else if (r < 0.70) steps.push(e => e.ack(jid, tok));
          else if (r < 0.84) steps.push(e => e.nack(jid, tok));
          else {
            now += 3 + Math.floor(rng() * 10);
            const snap = now;
            steps.push(e => e.reapTimeouts(snap));
          }
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createRetryQueueOracle, createCandidate, cfgs, i => seqs[i], 'queueStats');
    },
  },

  // 7. subscription-seat-packs
  {
    id: 'subscription-seat-packs',
    createOracle: createSeatPoolOracle,
    createSilentDriftMutant: createSeatPoolMutant,
    spec: `Implement \`createEngine()\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a subscription seat-pack pool with logical clock \`currentNow = 0\` (advancing only via \`revokeOrExpirePacks\`). Pack & user tiers are \`'basic'\` (rank 1) and \`'pro'\` (rank 2): a \`'basic'\` user can use \`'basic'\` or \`'pro'\` packs, while a \`'pro'\` user requires \`'pro'\` packs. Roles are \`'member'\` (1 seat) and \`'admin'\` (2 seats), which may split across multiple eligible active packs. Seat allocation ALWAYS draws from eligible packs with free seats ordered by \`(packTierRank ASC, expiresAt ASC, packId ASC)\`. Active \`packId\`s are unique among currently active packs. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`addPack(packId, tier, seats, expiresAt)\` -> \`{ packId, seats }\` (unique active \`packId\`, positive integer \`seats\`, integer \`expiresAt > currentNow\`).
- \`assignUser(userId, tier, role)\` -> \`{ userId, seatsUsed }\` (\`userId\` must not already be \`'active'\`—a \`'suspended'\` or new \`userId\` is eligible; allocates \`seatsUsed\` seats).
- \`updateUser(userId, newTier, newRole)\` -> \`{ userId, seatsUsed }\` (for currently \`'active'\` \`userId\`; releases \`userId\`'s current seats and re-allocates for \`(newTier, newRole)\` using the canonical pack ordering—rolling back \`userId\`'s exact prior seat allocation and throwing an \`Error\` if insufficient eligible seats exist).
- \`unassignUser(userId)\` -> \`{ userId, freedSeats }\` (removes an \`'active'\` or \`'suspended'\` \`userId\`, freeing any seats they held).
- \`revokeOrExpirePacks(now, specificPackId = null)\` -> \`{ removedPacks, reboundUsers, suspendedUsers }\` (requires integer \`now >= currentNow\`, and if \`specificPackId !== null\` it must be an active pack; advances \`currentNow = now\`, removes \`specificPackId\` plus all packs with \`expiresAt <= now\`, then visits active users who held >= 1 seat on any removed pack in lexicographical \`userId ASC\` order: each impacted user attempts to allocate replacements for ONLY their lost seats from remaining packs; if successful they count in \`reboundUsers\`, otherwise they release all their surviving seats on other packs, become \`'suspended'\`, and count in \`suspendedUsers\`).
- \`poolSummary()\` -> \`{ totalCapacity, usedSeats, freeSeats, activeUsers, suspendedUsers, activePacks }\`.`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(cleanVal(e.addPack('P1', 'basic', 2, 20)), { packId: 'P1', seats: 2 });
      assert.deepEqual(cleanVal(e.assignUser('u1', 'basic', 'admin')), { userId: 'u1', seatsUsed: 2 });
      assert.deepEqual(cleanVal(e.unassignUser('u1')), { userId: 'u1', freedSeats: 2 });
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [[
        e => e.addPack('P1', 'basic', 2, 10),
        e => e.addPack('P2', 'pro', 2, 30),
        e => e.assignUser('u2', 'basic', 'admin'), // takes 2 from P1 (basic rank 1 < pro rank 2)
        e => e.assignUser('u1', 'pro', 'member'), // takes 1 from P2
        e => e.updateUser('u2', 'pro', 'admin'), // needs 2 pro seats, only 1 free on P2 -> MUST throw and keep u2 on P1!
        e => e.revokeOrExpirePacks(10, null), // P1 expires! u2 lost 2 basic seats, only 1 free on P2 -> u2 suspended!
        e => e.assignUser('u2', 'pro', 'member'), // suspended u2 re-assigned as pro member on P2's 1 free seat!
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(17011 + s * 83);
        let now = 0;
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const pid = 'P' + Math.floor(rng() * 5);
          const uid = 'u' + Math.floor(rng() * 5);
          const tier = rng() < 0.5 ? 'basic' : 'pro';
          const role = rng() < 0.55 ? 'member' : 'admin';
          const seats = 1 + Math.floor(rng() * 4);
          if (r < 0.28) {
            const exp = now + 3 + Math.floor(rng() * 15);
            steps.push(e => e.addPack(pid, tier, seats, exp));
          } else if (r < 0.52) {
            steps.push(e => e.assignUser(uid, tier, role));
          } else if (r < 0.72) {
            steps.push(e => e.updateUser(uid, tier, role));
          } else if (r < 0.84) {
            steps.push(e => e.unassignUser(uid));
          } else {
            now += Math.floor(rng() * 6);
            const snap = now;
            const targetPid = rng() < 0.45 ? pid : null;
            steps.push(e => e.revokeOrExpirePacks(snap, targetPid));
          }
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createSeatPoolOracle, createCandidate, cfgs, i => seqs[i], 'poolSummary');
    },
  },

  // 8. alias-tag-index
  {
    id: 'alias-tag-index',
    createOracle: createAliasTagOracle,
    createSilentDriftMutant: createAliasTagMutant,
    spec: `Implement \`createEngine()\` and \`runSelfTests(createEngine)\` in plain JavaScript.

Manage a document, unique-alias, and inverted-tag index. Identifier namespace is shared between primary \`docId\`s and \`alias\`es: an identifier currently bound as an \`alias\` cannot be passed as \`docId\` to \`putDoc\`, and a primary \`docId\` cannot be passed as \`alias\` to \`bindAlias\`. Every tag string is normalized via \`tag.trim().toLowerCase()\` (empty/whitespace-only tags or empty identifiers are invalid). Invalid calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`putDoc(docId, tags)\` -> \`{ docId, tagCount }\` (creates or replaces \`docId\`'s deduplicated normalized tag set while keeping any existing aliases pointing to \`docId\`).
- \`bindAlias(alias, targetIdOrAlias)\` -> \`{ alias, docId }\` (resolves \`targetIdOrAlias\` to its canonical \`docId\`; binds \`alias -> docId\`; idempotent if \`alias\` already resolves to that same \`docId\`, throws if \`alias\` is a primary \`docId\` or bound to a different doc).
- \`retag(idOrAlias, addTags = [], removeTags = [])\` -> \`{ docId, tagCount }\` (resolves \`idOrAlias\` to canonical \`docId\`; validates all tags first, adds \`addTags\`, then removes \`removeTags\`).
- \`mergeInto(sourceIdOrAlias, targetIdOrAlias)\` -> \`{ targetDocId, tagCount, aliasCount }\` (resolves both to canonical \`sourceDoc\` and \`targetDoc\`, throwing if missing or \`sourceDoc === targetDoc\`; unions \`sourceDoc\`'s tags into \`targetDoc\`, migrates all of \`sourceDoc\`'s aliases PLUS \`sourceDoc\`'s own former primary ID string into aliases of \`targetDoc\`, and deletes \`sourceDoc\` as a standalone document).
- \`deleteDoc(idOrAlias)\` -> \`{ deletedDocId, removedAliases }\` (resolves to canonical \`docId\`, removes \`docId\`, all its tag postings, and all its aliases).
- \`queryTag(tag)\` -> sorted array of canonical \`docId\`s currently carrying normalized \`tag\`.
- \`indexStats()\` -> \`{ docs, aliases, distinctTags, totalPostings }\` (\`distinctTags\` = tags with \`>= 1\` document; \`totalPostings\` = sum of \`tagCount\` across active documents).`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(cleanVal(e.putDoc('d1', ['JS', 'Node'])), { docId: 'd1', tagCount: 2 });
      assert.deepEqual(cleanVal(e.bindAlias('a1', 'd1')), { alias: 'a1', docId: 'd1' });
      assert.deepEqual(cleanVal(e.queryTag('js')), ['d1']);
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [[
        e => e.putDoc('d1', ['Alpha', 'Beta']),
        e => e.putDoc('d2', ['beta', 'Gamma']),
        e => e.bindAlias('a1', 'd1'),
        e => e.bindAlias('a2', 'a1'), // transitive target resolution -> d1!
        e => e.putDoc('a1', ['x']), // collides with active alias -> throw!
        e => e.mergeInto('a1', 'd2'), // merges d1 -> d2! 'd1', 'a1', 'a2' are now 3 aliases of 'd2'!
        e => e.queryTag('beta'),
        e => e.retag('d1', ['Delta'], ['alpha']), // 'd1' resolves as alias of 'd2'!
        e => e.deleteDoc('a2'), // deletes d2 and all 3 aliases!
      ]];
      const tagPool = ['alpha', ' BETA ', 'Gamma', 'delta', '   '];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(18013 + s * 89);
        const ids = ['x0', 'x1', 'x2', 'x3', 'x4', 'x5'];
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const i1 = ids[Math.floor(rng() * ids.length)];
          const i2 = ids[Math.floor(rng() * ids.length)];
          const mkTags = n => Array.from({ length: n }, () => tagPool[Math.floor(rng() * (rng() < 0.92 ? 4 : 5))]);
          const t1 = mkTags(1 + Math.floor(rng() * 3));
          const t2 = mkTags(Math.floor(rng() * 2));
          const qt = tagPool[Math.floor(rng() * 4)];
          if (r < 0.28) steps.push(e => e.putDoc(i1, t1));
          else if (r < 0.48) steps.push(e => e.bindAlias(i1, i2));
          else if (r < 0.66) steps.push(e => e.retag(i1, t1, t2));
          else if (r < 0.80) steps.push(e => e.mergeInto(i1, i2));
          else if (r < 0.90) steps.push(e => e.deleteDoc(i1));
          else steps.push(e => e.queryTag(qt));
        }
        seqs.push(steps);
      }
      return runSequenceBattery(createAliasTagOracle, createCandidate, cfgs, i => seqs[i], 'indexStats');
    },
  },
];

export const ENGINE_BY_ID = new Map(ENGINES.map(e => [e.id, e]));
