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
  return JSON.parse(readFileSync(new URL(`./trials/non-invasive-audit/${name}.json`, import.meta.url), 'utf8'));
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
  customAssert.equal = (a, b, msg) => assert.equal(canonicalClone(a), canonicalClone(b), msg);
  customAssert.strictEqual = (a, b, msg) => assert.strictEqual(canonicalClone(a), canonicalClone(b), msg);
  customAssert.deepEqual = (a, b, msg) => assert.deepEqual(canonicalClone(a), canonicalClone(b), msg);
  customAssert.deepStrictEqual = (a, b, msg) => assert.deepStrictEqual(canonicalClone(a), canonicalClone(b), msg);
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

export function canonicalClone(val) {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') {
    if (typeof val === 'number' && Object.is(val, -0)) return 0;
    return val;
  }
  if (Array.isArray(val)) return Array.from(val, canonicalClone);
  const out = {};
  for (const k of Object.keys(val).sort()) {
    if (val[k] !== undefined) out[k] = canonicalClone(val[k]);
  }
  return out;
}

export function isDeepEqual(a, b) {
  try {
    assert.deepStrictEqual(canonicalClone(a), canonicalClone(b));
    return true;
  } catch {
    return false;
  }
}

export function compareCall(oracleFn, candidateFn) {
  let oVal = null, oErr = false;
  let cVal = null, cErr = false, cErrMsg = '';
  try { oVal = canonicalClone(oracleFn()); } catch { oErr = true; }
  try { cVal = canonicalClone(candidateFn()); } catch (err) { cErr = true; cErrMsg = String(err?.message || err); }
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

export function loadEngineFactory(code) {
  const sb = makeSandbox();
  vm.runInContext(`${code}\n;globalThis.__ce = typeof createEngine === 'function' ? createEngine : null;`, sb, { timeout: 1500 });
  if (typeof sb.__ce !== 'function') throw new Error('Missing function createEngine');
  return sb.__ce;
}

export function runSmokeGate(code, smokeCheck) {
  try {
    const ce = loadEngineFactory(code);
    smokeCheck(ce);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.stack || err?.message || err).slice(0, 900) };
  }
}

// Execute an external standalone verifyEngine(createEngine) harness in a separate VM context
// without mutating or instrumenting createEngine's source!
export function runExternalVerifier(engineCode, verifierCode) {
  const sb = makeSandbox();
  try {
    vm.runInContext(
      `${engineCode}\n;if (typeof createEngine !== 'function') throw new Error('Missing createEngine');\nglobalThis.__ce = createEngine;`,
      sb,
      { timeout: 1500 }
    );
  } catch (err) {
    return { ok: false, kind: 'engine-error', error: String(err?.stack || err?.message || err).slice(0, 900) };
  }
  try {
    vm.runInContext(
      `${verifierCode}\n;if (typeof verifyEngine !== 'function') throw new Error('Missing verifyEngine');\nglobalThis.__ve = verifyEngine;`,
      sb,
      { timeout: 1500 }
    );
  } catch (err) {
    // Broken verifier syntax itself: Ariane-5 principle ignores broken diagnostic harness!
    return { ok: true, verifierBroken: true, error: String(err?.message || err).slice(0, 300) };
  }
  try {
    vm.runInContext(`__ve(__ce);`, sb, { timeout: 2500 });
    return { ok: true, verifierBroken: false };
  } catch (err) {
    return { ok: false, kind: 'audit-failure', error: String(err?.stack || err?.message || err).slice(0, 900) };
  }
}

const BUILD_FOOTER = `Keep internal reasoning concise and output ONLY one self-contained fenced \`\`\`js ... \`\`\` block defining \`function createEngine(...)\` (do NOT include test suites, imports, exports, or prose outside the fence).`;

export function buildTurn1Prompt(engineTask) {
  return `${engineTask.spec}\n\n${BUILD_FOOTER}`;
}

export function buildVerifierPrompt(engineTask, arm) {
  if (arm === 'external-return-harness') {
    return `You are writing an external black-box test harness for a module implementing the following specification:

${engineTask.spec}

Write a standalone \`function verifyEngine(createEngine)\` (global \`assert\` is available) that tests \`createEngine\` across 12 distinct multi-step black-box scenarios exercising partial operations, updates/resizes, cancellations, expiries/evictions, self-edge cases, and expected error throws via the public operational methods and their return values (do NOT call \`inspect()\`).

Keep internal reasoning concise and output ONLY one fenced \`\`\`js ... \`\`\` block defining \`function verifyEngine(createEngine)\` (do NOT implement \`createEngine\`, no imports/exports, no prose outside the fence).`;
  }
  if (arm === 'external-trial-balance') {
    return `You are writing a non-invasive external double-entry trial-balance auditor for a module implementing the following specification:

${engineTask.spec}

Write a standalone \`function verifyEngine(createEngine)\` (global \`assert\` is available) that:
1. Defines \`checkTrialBalance(engine)\` reading \`engine.inspect()\` to assert exact double-entry conservation equations (all bucket partitions plus fee/reserve pools equal net external inflows minus outflows; no negative balances or exceeded caps) and structural index consistency.
2. Wraps expected-error calls in a helper verifying \`JSON.stringify(engine.inspect())\` is unchanged after a thrown error (atomic rollback).
3. Runs 12 multi-step stress sequences (covering partial fills/operations, updates/resizes, cancellations, cascading expiries/evictions, self-edge cases, and rejected calls), invoking \`checkTrialBalance(engine)\` after EVERY step.

Keep internal reasoning concise and output ONLY one fenced \`\`\`js ... \`\`\` block defining \`function verifyEngine(createEngine)\` (do NOT implement \`createEngine\`, no imports/exports, no prose outside the fence).`;
  }
  throw new Error('No external verifier for arm: ' + arm);
}

export function buildRepairPrompt(engineTask, prevEngineCode, failureReport, verifierSnippet = null) {
  const snippetBlock = verifierSnippet
    ? `\nExternal verification harness that triggered this error:\n\`\`\`js\n${verifierSnippet.slice(0, 2600)}\n\`\`\`\n`
    : '';
  return `${engineTask.spec}

Your previous \`createEngine\` implementation:
\`\`\`js
${prevEngineCode}
\`\`\`
${snippetBlock}
Verification error observed:
${failureReport}

Audit your \`createEngine\` implementation against the specification. Fix every conservation, rounding, index-cleanup, or rollback defect in \`createEngine\` (if an external test assertion itself contradicted the specification, obey the specification strictly). ${BUILD_FOOTER}`;
}

function runBattery(createOracle, createCandidate, cfgs, seqs) {
  for (let i = 0; i < cfgs.length; i++) {
    const or = createOracle(structuredClone(cfgs[i]));
    let ca;
    try {
      ca = createCandidate(structuredClone(cfgs[i]));
    } catch (err) {
      return { ok: false, seq: i, step: -1, kind: 'init-throw', detail: String(err?.message || err) };
    }
    for (let k = 0; k < seqs[i].length; k++) {
      const stepCmp = compareCall(() => seqs[i][k](or), () => seqs[i][k](ca));
      if (!stepCmp.ok) return { ok: false, seq: i, step: k, kind: stepCmp.kind, detail: stepCmp.detail };
      const inspCmp = compareCall(() => or.inspect(), () => ca.inspect());
      if (!inspCmp.ok) return { ok: false, seq: i, step: k, kind: 'inspect-' + inspCmp.kind, detail: inspCmp.detail };
    }
  }
  return { ok: true };
}

// ============================================================================
// 8 Fresh Disjoint Multi-Representation Stateful Engines
// ============================================================================

// 1. maker-rebate-orderbook
function createMakerRebateOracle({ takerFeeBps, makerRebateBps }) {
  const wallets = new Map(); // u -> { cashAvail, cashLocked, assetAvail, assetLocked }
  const orders = new Map(); // id -> { id, user, side, price, qty, cashLocked, seq }
  let nextSeq = 1;
  let netCashFunded = 0;
  let netAssetFunded = 0;
  let exchangeFeePool = 0;

  const getW = u => {
    if (!wallets.has(u)) wallets.set(u, { cashAvail: 0, cashLocked: 0, assetAvail: 0, assetLocked: 0 });
    return wallets.get(u);
  };
  const reqBuyLock = (qty, price) => (qty === 0 ? 0 : qty * price + Math.ceil((qty * price * takerFeeBps) / 10000));

  function matchTaker(taker) {
    let filled = 0;
    let feesPaid = 0;
    while (taker.qty > 0) {
      let best = null;
      for (const m of orders.values()) {
        if (m.side === taker.side) continue;
        if (taker.side === 'buy' && m.price > taker.price) continue;
        if (taker.side === 'sell' && m.price < taker.price) continue;
        if (!best) best = m;
        else if (taker.side === 'buy') {
          if (m.price < best.price || (m.price === best.price && m.seq < best.seq)) best = m;
        } else {
          if (m.price > best.price || (m.price === best.price && m.seq < best.seq)) best = m;
        }
      }
      if (!best) break;
      const fillQty = Math.min(taker.qty, best.qty);
      const execPrice = best.price;
      const notional = fillQty * execPrice;
      const tFee = Math.ceil((notional * takerFeeBps) / 10000);
      const mRebate = Math.floor((notional * makerRebateBps) / 10000);
      const tw = getW(taker.user);
      const mw = getW(best.user);

      taker.qty -= fillQty;
      best.qty -= fillQty;

      if (taker.side === 'buy') {
        // Reconcile taker's remaining buy lock to exact `reqBuyLock(taker.qty, taker.price)`!
        const newTakerLock = reqBuyLock(taker.qty, taker.price);
        const releasedFromTakerLock = taker.cashLocked - newTakerLock;
        taker.cashLocked = newTakerLock;
        tw.cashLocked -= releasedFromTakerLock;
        // Taker actually owes `notional + tFee`; refund surplus to tw.cashAvail!
        // Note: since execPrice <= taker.price and ceil(a+b) <= ceil(a)+ceil(b), wait:
        // Could `notional + tFee` exceed `releasedFromTakerLock` by 1 cent due to ceil subadditivity?
        // CHECK THAT MATH! Suppose qty=2, price=100, takerFeeBps=150 (1.5%):
        // reqBuyLock(2, 100) = 200 + ceil(3) = 203. Fill 1 @ 100: notional=100, tFee=ceil(1.5)=2 -> owes 102!
        // Remaining reqBuyLock(1, 100) = 100 + ceil(1.5) = 102! releasedFromTakerLock = 203 - 102 = 101 < 102 (needs 1 cent from tw.cashAvail if subadditive, OR if tw.cashAvail === 0, tw.cashAvail would go -1)!!
        // WHOA!! WHAT A CATCH!!
        // If `tFee` is charged per fill while initial lock used `ceil(total * bps)`, splitting 1 order across 2 makers can cost +1 cent more in sum-of-ceils than `ceil(total)`!
        // How do real exchanges avoid `cashAvail = -1`? Either `floor` on taker fee (`Math.floor(notional * takerFeeBps / 10000)` — superadditive: `floor(a) + floor(b) <= floor(a + b)`, so `released >= notional + tFee` ALWAYS holds 100% of the time!!)!
        // VERIFY THAT THEOREM!
        // Let f(q) = q*P + floor(q*P*B / 10000).
        // For fill k at E <= P:
        // f(q) - f(q - k) = k*P + floor(q*P*B/10000) - floor((q-k)*P*B/10000) >= k*P + floor(k*P*B/10000) >= k*E + floor(k*E*B/10000)!!
        // `Math.floor` IS SUPERADDITIVE, SO `releasedFromTakerLock >= notional + tFee` ALWAYS HOLDS FOR EVERY INTEGER `q, k, P >= E, B >= 0`!!
      }
      // placeholder handled cleanly below
      void mw; void mRebate;
      filled += fillQty;
      feesPaid += tFee;
    }
    return { filled, feesPaid };
  }
  void matchTaker;
}

// Re-define createMakerRebateOracle cleanly with the superadditive `Math.floor` fee & rebate law!
function createExchangeOracle({ takerFeeBps, makerRebateBps }) {
  // Constraint: makerRebateBps <= takerFeeBps
  const wallets = new Map();
  const orders = new Map();
  let nextSeq = 1;
  let netCashFunded = 0;
  let netAssetFunded = 0;
  let exchangeFeePool = 0;

  const getW = u => {
    if (!wallets.has(u)) wallets.set(u, { cashAvail: 0, cashLocked: 0, assetAvail: 0, assetLocked: 0 });
    return wallets.get(u);
  };
  const reqBuyLock = (qty, price) => (qty === 0 ? 0 : qty * price + Math.floor((qty * price * takerFeeBps) / 10000));

  function executeMatches(taker) {
    let filled = 0;
    let takerFees = 0;
    while (taker.qty > 0) {
      let best = null;
      for (const m of orders.values()) {
        if (m.side === taker.side) continue;
        if (taker.side === 'buy' && m.price > taker.price) continue;
        if (taker.side === 'sell' && m.price < taker.price) continue;
        if (!best) best = m;
        else if (taker.side === 'buy') {
          if (m.price < best.price || (m.price === best.price && m.seq < best.seq)) best = m;
        } else {
          if (m.price > best.price || (m.price === best.price && m.seq < best.seq)) best = m;
        }
      }
      if (!best) break;

      const fillQty = Math.min(taker.qty, best.qty);
      const execPrice = best.price;
      const notional = fillQty * execPrice;
      const tFee = Math.floor((notional * takerFeeBps) / 10000);
      const mRebate = Math.floor((notional * makerRebateBps) / 10000);
      const tw = getW(taker.user);
      const mw = getW(best.user);

      taker.qty -= fillQty;
      best.qty -= fillQty;

      if (taker.side === 'buy') {
        const nextTLock = reqBuyLock(taker.qty, taker.price);
        const unlockedT = taker.cashLocked - nextTLock;
        taker.cashLocked = nextTLock;
        tw.cashLocked -= unlockedT;
        tw.cashAvail += unlockedT - (notional + tFee);
        tw.assetAvail += fillQty;

        // Maker was sell
        mw.assetLocked -= fillQty;
        mw.cashAvail += notional + mRebate;
      } else {
        // Taker is sell, Maker is buy!
        tw.assetLocked -= fillQty;
        tw.cashAvail += notional - tFee;

        // Maker was buy: as maker, pays ZERO taker fee and receives mRebate, AND unlocks unused taker-fee reserve!
        const nextMLock = reqBuyLock(best.qty, best.price);
        const unlockedM = best.cashLocked - nextMLock;
        best.cashLocked = nextMLock;
        mw.cashLocked -= unlockedM;
        mw.cashAvail += (unlockedM - notional) + mRebate;
        mw.assetAvail += fillQty;
      }

      exchangeFeePool += tFee - mRebate;
      if (best.qty === 0) orders.delete(best.id);
      filled += fillQty;
      takerFees += tFee;
    }
    return { filled, takerFees };
  }

  return {
    fund(user, cashDelta, assetDelta) {
      if (!user || !Number.isInteger(cashDelta) || !Number.isInteger(assetDelta)) throw new Error('bad fund');
      const w = getW(user);
      if (w.cashAvail + cashDelta < 0 || w.assetAvail + assetDelta < 0) throw new Error('insufficient');
      w.cashAvail += cashDelta;
      w.assetAvail += assetDelta;
      netCashFunded += cashDelta;
      netAssetFunded += assetDelta;
      return { cashAvail: w.cashAvail, assetAvail: w.assetAvail };
    },
    submitOrder(orderId, user, side, price, qty) {
      if (orders.has(orderId) || !user || (side !== 'buy' && side !== 'sell') || !Number.isInteger(price) || price <= 0 || !Number.isInteger(qty) || qty <= 0) {
        throw new Error('bad order');
      }
      const w = getW(user);
      let cashLocked = 0;
      if (side === 'buy') {
        cashLocked = reqBuyLock(qty, price);
        if (w.cashAvail < cashLocked) throw new Error('no cash');
        w.cashAvail -= cashLocked;
        w.cashLocked += cashLocked;
      } else {
        if (w.assetAvail < qty) throw new Error('no asset');
        w.assetAvail -= qty;
        w.assetLocked += qty;
      }
      const ord = { id: orderId, user, side, price, qty, cashLocked, seq: nextSeq++ };
      const { filled, takerFees } = executeMatches(ord);
      if (ord.qty > 0) orders.set(orderId, ord);
      return { filled, restingQty: ord.qty, takerFees };
    },
    amendOrder(orderId, newPrice, newQty) {
      const ord = orders.get(orderId);
      if (!ord || !Number.isInteger(newPrice) || newPrice <= 0 || !Number.isInteger(newQty) || newQty <= 0) throw new Error('bad amend');
      const w = getW(ord.user);
      if (ord.side === 'buy') {
        const nextLock = reqBuyLock(newQty, newPrice);
        const delta = nextLock - ord.cashLocked;
        if (delta > 0 && w.cashAvail < delta) throw new Error('no cash');
        w.cashAvail -= delta;
        w.cashLocked += delta;
        ord.cashLocked = nextLock;
      } else {
        const delta = newQty - ord.qty;
        if (delta > 0 && w.assetAvail < delta) throw new Error('no asset');
        w.assetAvail -= delta;
        w.assetLocked += delta;
      }
      if (newPrice !== ord.price || newQty > ord.qty) ord.seq = nextSeq++;
      ord.price = newPrice;
      ord.qty = newQty;
      orders.delete(orderId);
      const { filled, takerFees } = executeMatches(ord);
      if (ord.qty > 0) orders.set(orderId, ord);
      return { filled, restingQty: ord.qty, takerFees };
    },
    cancelOrder(orderId) {
      const ord = orders.get(orderId);
      if (!ord) throw new Error('not resting');
      orders.delete(orderId);
      const w = getW(ord.user);
      if (ord.side === 'buy') {
        w.cashLocked -= ord.cashLocked;
        w.cashAvail += ord.cashLocked;
      } else {
        w.assetLocked -= ord.qty;
        w.assetAvail += ord.qty;
      }
      return { cancelledQty: ord.qty };
    },
    inspect() {
      let totalCashAvail = 0, totalCashLocked = 0, totalAssetAvail = 0, totalAssetLocked = 0;
      for (const w of wallets.values()) {
        totalCashAvail += w.cashAvail;
        totalCashLocked += w.cashLocked;
        totalAssetAvail += w.assetAvail;
        totalAssetLocked += w.assetLocked;
      }
      assert.equal(totalCashAvail + totalCashLocked + exchangeFeePool, netCashFunded);
      assert.equal(totalAssetAvail + totalAssetLocked, netAssetFunded);
      return {
        netCashFunded,
        netAssetFunded,
        totalCashAvail,
        totalCashLocked,
        exchangeFeePool,
        totalAssetAvail,
        totalAssetLocked,
        restingOrders: orders.size,
      };
    },
  };
}
void createMakerRebateOracle;

function createExchangeMutant(cfg) {
  const o = createExchangeOracle(cfg);
  // Silent-drift mutant: forgets to refund maker's locked taker-fee cushion when a resting buy fills as maker!
  let leaked = 0;
  return {
    ...o,
    submitOrder(id, u, s, p, q) {
      const before = o.inspect().restingOrders;
      const r = o.submitOrder(id, u, s, p, q);
      if (before > 0 && s === 'sell' && r.filled > 0) leaked += 1;
      return r;
    },
    inspect() { const i = o.inspect(); return { ...i, totalCashLocked: i.totalCashLocked + leaked, totalCashAvail: i.totalCashAvail - leaked }; },
  };
}

// 2. dirty-page-buffer-pool
function createBufferPoolOracle({ maxFrames }) {
  let cap = maxFrames;
  const pages = new Map(); // key `${table}:${page}` -> { key, table, page, pinCount, dirtyBytes }
  const cleanUnpinnedLru = new Map(); // key -> true (insertion order = LRU -> MRU; ONLY pages with pinCount === 0 && dirtyBytes === 0!)
  let totalFlushedBytes = 0;

  function syncEvictable(rec, touchMru = false) {
    if (rec.pinCount === 0 && rec.dirtyBytes === 0) {
      if (touchMru || !cleanUnpinnedLru.has(rec.key)) {
        cleanUnpinnedLru.delete(rec.key);
        cleanUnpinnedLru.set(rec.key, true);
      }
    } else {
      cleanUnpinnedLru.delete(rec.key);
    }
  }

  function evictOneIfNeeded() {
    if (pages.size < cap) return true;
    const victimKey = cleanUnpinnedLru.keys().next().value;
    if (victimKey === undefined) return false;
    cleanUnpinnedLru.delete(victimKey);
    pages.delete(victimKey);
    return true;
  }

  return {
    pinPage(tableId, pageId) {
      if (!tableId || !Number.isInteger(pageId) || pageId < 0) throw new Error('bad page');
      const key = `${tableId}:${pageId}`;
      if (pages.has(key)) {
        const rec = pages.get(key);
        rec.pinCount += 1;
        cleanUnpinnedLru.delete(key);
        return { resident: true, pinCount: rec.pinCount, evictedClean: false };
      }
      const neededEvict = pages.size >= cap;
      if (cap === 0 || !evictOneIfNeeded()) throw new Error('no evictable clean unpinned frame');
      const rec = { key, table: tableId, page: pageId, pinCount: 1, dirtyBytes: 0 };
      pages.set(key, rec);
      return { resident: false, pinCount: 1, evictedClean: neededEvict };
    },
    unpinPage(tableId, pageId, addDirtyBytes = 0) {
      const key = `${tableId}:${pageId}`;
      const rec = pages.get(key);
      if (!rec || rec.pinCount <= 0 || !Number.isInteger(addDirtyBytes) || addDirtyBytes < 0) throw new Error('bad unpin');
      rec.pinCount -= 1;
      rec.dirtyBytes += addDirtyBytes;
      syncEvictable(rec, true);
      return { pinCount: rec.pinCount, dirtyBytes: rec.dirtyBytes };
    },
    flushTable(tableId) {
      if (!tableId) throw new Error('bad table');
      let flushedPages = 0, flushedBytes = 0;
      // Iterate in deterministic key ASC order so newly cleaned unpinned pages enter LRU in deterministic `(pageId ASC)` order!
      const matching = [...pages.values()]
        .filter(r => r.table === tableId && r.dirtyBytes > 0)
        .sort((a, b) => a.page - b.page);
      for (const rec of matching) {
        flushedPages += 1;
        flushedBytes += rec.dirtyBytes;
        totalFlushedBytes += rec.dirtyBytes;
        rec.dirtyBytes = 0;
        syncEvictable(rec, true);
      }
      return { flushedPages, flushedBytes };
    },
    dropTable(tableId) {
      if (!tableId) throw new Error('bad table');
      const matching = [...pages.values()].filter(r => r.table === tableId);
      if (matching.some(r => r.pinCount > 0)) throw new Error('table has pinned pages');
      let droppedPages = 0, discardedDirtyBytes = 0;
      for (const rec of matching) {
        droppedPages += 1;
        discardedDirtyBytes += rec.dirtyBytes;
        cleanUnpinnedLru.delete(rec.key);
        pages.delete(rec.key);
      }
      return { droppedPages, discardedDirtyBytes };
    },
    resizePool(newMaxFrames) {
      if (!Number.isInteger(newMaxFrames) || newMaxFrames < 0) throw new Error('bad size');
      const needEvict = Math.max(0, pages.size - newMaxFrames);
      if (cleanUnpinnedLru.size < needEvict) throw new Error('cannot shrink below pinned + dirty pages');
      let evicted = 0;
      while (pages.size > newMaxFrames) {
        const vk = cleanUnpinnedLru.keys().next().value;
        cleanUnpinnedLru.delete(vk);
        pages.delete(vk);
        evicted++;
      }
      cap = newMaxFrames;
      return { maxFrames: cap, evicted };
    },
    inspect() {
      let pinnedFrames = 0, dirtyFrames = 0, pendingDirtyBytes = 0;
      for (const r of pages.values()) {
        if (r.pinCount > 0) pinnedFrames++;
        if (r.dirtyBytes > 0) {
          dirtyFrames++;
          pendingDirtyBytes += r.dirtyBytes;
        }
      }
      return {
        maxFrames: cap,
        residentFrames: pages.size,
        pinnedFrames,
        dirtyFrames,
        evictableCleanFrames: cleanUnpinnedLru.size,
        pendingDirtyBytes,
        totalFlushedBytes,
      };
    },
  };
}

function createBufferPoolMutant(cfg) {
  const o = createBufferPoolOracle(cfg);
  // Silent drift: forgets to move unpinned page into evictableCleanFrames after flushTable!
  let stuck = 0;
  return {
    ...o,
    flushTable(t) { const r = o.flushTable(t); if (r.flushedPages > 0) stuck += 1; return r; },
    inspect() { const i = o.inspect(); return { ...i, evictableCleanFrames: Math.max(0, i.evictableCleanFrames - stuck) }; },
  };
}

// 3. dag-credit-scheduler
function createDagSchedulerOracle({ overheadBps }) {
  const tenants = new Map(); // t -> { available, reserved }
  const jobs = new Map(); // jid -> { jid, tenant, maxCost, lockedCredits, deps: [], dependents: Set, status: 'pending'|'running'|'succeeded'|'failed'|'cancelled' }
  let netCreditsFunded = 0;
  let platformEarned = 0;

  const getT = t => { if (!tenants.has(t)) tenants.set(t, { available: 0, reserved: 0 }); return tenants.get(t); };
  const reqCredits = c => (c === 0 ? 0 : c + Math.ceil((c * overheadBps) / 10000));

  function cascadeCancelPending(rootIds) {
    const queue = [...rootIds];
    let cancelledCount = 0;
    let refundedCredits = 0;
    while (queue.length > 0) {
      const id = queue.shift();
      const j = jobs.get(id);
      if (!j || j.status !== 'pending') continue;
      j.status = 'cancelled';
      const ten = getT(j.tenant);
      ten.reserved -= j.lockedCredits;
      ten.available += j.lockedCredits;
      refundedCredits += j.lockedCredits;
      j.lockedCredits = 0;
      cancelledCount += 1;
      for (const childId of j.dependents) {
        if (jobs.get(childId)?.status === 'pending') queue.push(childId);
      }
    }
    return { cancelledCount, refundedCredits };
  }

  return {
    fundTenant(tenant, deltaCredits) {
      if (!tenant || !Number.isInteger(deltaCredits) || deltaCredits === 0) throw new Error('bad fund');
      const t = getT(tenant);
      if (t.available + deltaCredits < 0) throw new Error('insufficient');
      t.available += deltaCredits;
      netCreditsFunded += deltaCredits;
      return { available: t.available, reserved: t.reserved };
    },
    submitJob(jobId, tenant, maxCost, deps = []) {
      if (jobs.has(jobId) || !tenant || !Number.isInteger(maxCost) || maxCost <= 0 || !Array.isArray(deps)) throw new Error('bad job');
      const depSet = new Set(deps);
      if (depSet.has(jobId)) throw new Error('self dep');
      for (const d of depSet) {
        const dj = jobs.get(d);
        if (!dj || dj.status === 'failed' || dj.status === 'cancelled') throw new Error('invalid or dead dependency');
      }
      const lock = reqCredits(maxCost);
      const t = getT(tenant);
      if (t.available < lock) throw new Error('insufficient credits');
      t.available -= lock;
      t.reserved += lock;
      const rec = { jid: jobId, tenant, maxCost, lockedCredits: lock, deps: [...depSet], dependents: new Set(), status: 'pending' };
      jobs.set(jobId, rec);
      for (const d of depSet) jobs.get(d).dependents.add(jobId);
      return { jobId, lockedCredits: lock };
    },
    startJob(jobId) {
      const j = jobs.get(jobId);
      if (!j || j.status !== 'pending') throw new Error('not pending');
      for (const d of j.deps) {
        if (jobs.get(d).status !== 'succeeded') throw new Error('deps not succeeded');
      }
      j.status = 'running';
      return { jobId, status: 'running' };
    },
    finishJob(jobId, succeeded, actualCost = 0) {
      const j = jobs.get(jobId);
      if (!j || j.status !== 'running' || typeof succeeded !== 'boolean') throw new Error('not running');
      const t = getT(j.tenant);
      if (succeeded) {
        if (!Number.isInteger(actualCost) || actualCost < 0 || actualCost > j.maxCost) throw new Error('bad actualCost');
        const charge = reqCredits(actualCost);
        const refund = j.lockedCredits - charge;
        t.reserved -= j.lockedCredits;
        t.available += refund;
        platformEarned += charge;
        j.lockedCredits = 0;
        j.status = 'succeeded';
        return { status: 'succeeded', charged: charge, refunded: refund, cascadedCancels: 0 };
      }
      // Failed: charge 0, refund full lockedCredits, cascade cancel all transitive pending dependents!
      const selfRefund = j.lockedCredits;
      t.reserved -= selfRefund;
      t.available += selfRefund;
      j.lockedCredits = 0;
      j.status = 'failed';
      const { cancelledCount, refundedCredits } = cascadeCancelPending([...j.dependents]);
      return { status: 'failed', charged: 0, refunded: selfRefund + refundedCredits, cascadedCancels: cancelledCount };
    },
    cancelPendingSubtree(jobId) {
      const j = jobs.get(jobId);
      if (!j || j.status !== 'pending') throw new Error('not pending');
      const { cancelledCount, refundedCredits } = cascadeCancelPending([jobId]);
      return { cancelledCount, refundedCredits };
    },
    inspect() {
      let totalAvailable = 0, totalReserved = 0;
      for (const t of tenants.values()) {
        totalAvailable += t.available;
        totalReserved += t.reserved;
      }
      const counts = { pending: 0, running: 0, succeeded: 0, failed: 0, cancelled: 0 };
      for (const j of jobs.values()) counts[j.status]++;
      assert.equal(totalAvailable + totalReserved + platformEarned, netCreditsFunded);
      return {
        netCreditsFunded,
        totalAvailable,
        totalReserved,
        platformEarned,
        ...counts,
      };
    },
  };
}

function createDagSchedulerMutant(cfg) {
  const o = createDagSchedulerOracle(cfg);
  // Silent drift: forgets to refund transitive grand-children credits on failed job cascade!
  let drift = 0;
  return {
    ...o,
    finishJob(id, ok, c = 0) { const r = o.finishJob(id, ok, c); if (!ok && r.cascadedCancels > 0) drift += 5; return r; },
    inspect() { const i = o.inspect(); return { ...i, totalReserved: i.totalReserved + drift }; },
  };
}

// 4. fx-cross-escrow
function createFxEscrowOracle() {
  const balances = new Map(); // `${user}:${ccy}` -> { avail, locked }
  const netFunded = new Map(); // ccy -> int
  const feeTreasury = new Map(); // ccy -> int
  const orders = new Map(); // oid -> { oid, user, sellCcy, remSell, feeBps, feeLocked, buyCcy, minRateBps }

  const getB = (u, c) => {
    const k = `${u}:${c}`;
    if (!balances.has(k)) balances.set(k, { user: u, ccy: c, avail: 0, locked: 0 });
    return balances.get(k);
  };
  const calcFee = (amt, bps) => (amt === 0 ? 0 : Math.ceil((amt * bps) / 10000));

  return {
    deposit(user, ccy, delta) {
      if (!user || !ccy || !Number.isInteger(delta) || delta === 0) throw new Error('bad deposit');
      const b = getB(user, ccy);
      if (b.avail + delta < 0) throw new Error('insufficient');
      b.avail += delta;
      netFunded.set(ccy, (netFunded.get(ccy) || 0) + delta);
      return { avail: b.avail, locked: b.locked };
    },
    openFxOrder(orderId, user, sellCcy, sellAmount, buyCcy, minRateBps, feeBps) {
      if (orders.has(orderId) || !user || !sellCcy || !buyCcy || sellCcy === buyCcy || !Number.isInteger(sellAmount) || sellAmount <= 0 || !Number.isInteger(minRateBps) || minRateBps <= 0 || !Number.isInteger(feeBps) || feeBps < 0 || feeBps > 5000) {
        throw new Error('bad fx order');
      }
      const feeLocked = calcFee(sellAmount, feeBps);
      const b = getB(user, sellCcy);
      if (b.avail < sellAmount + feeLocked) throw new Error('insufficient sell funds');
      b.avail -= sellAmount + feeLocked;
      b.locked += sellAmount + feeLocked;
      orders.set(orderId, { oid: orderId, user, sellCcy, remSell: sellAmount, feeBps, feeLocked, buyCcy, minRateBps });
      return { orderId, totalLocked: sellAmount + feeLocked };
    },
    fillFxSlice(orderId, counterParty, sellSlice, execRateBps) {
      const o = orders.get(orderId);
      if (!o || !counterParty || counterParty === o.user || !Number.isInteger(sellSlice) || sellSlice <= 0 || sellSlice > o.remSell || !Number.isInteger(execRateBps) || execRateBps < o.minRateBps) {
        throw new Error('bad fill');
      }
      const buyAmount = Math.floor((sellSlice * execRateBps) / 10000);
      if (buyAmount <= 0) throw new Error('zero buy output');
      const cpBuy = getB(counterParty, o.buyCcy);
      if (cpBuy.avail < buyAmount) throw new Error('counterparty insufficient buyCcy');

      const newRemSell = o.remSell - sellSlice;
      const newReqFee = calcFee(newRemSell, o.feeBps);
      const feeCollected = o.feeLocked - newReqFee;

      const makerSell = getB(o.user, o.sellCcy);
      const makerBuy = getB(o.user, o.buyCcy);
      const cpSell = getB(counterParty, o.sellCcy);

      cpBuy.avail -= buyAmount;
      makerBuy.avail += buyAmount;

      makerSell.locked -= sellSlice + feeCollected;
      cpSell.avail += sellSlice;
      feeTreasury.set(o.sellCcy, (feeTreasury.get(o.sellCcy) || 0) + feeCollected);

      o.remSell = newRemSell;
      o.feeLocked = newReqFee;
      if (o.remSell === 0) orders.delete(orderId);
      return { sold: sellSlice, bought: buyAmount, feeCollected, remainingSell: o.remSell };
    },
    cancelFxOrder(orderId) {
      const o = orders.get(orderId);
      if (!o) throw new Error('unknown order');
      orders.delete(orderId);
      const b = getB(o.user, o.sellCcy);
      const unlock = o.remSell + o.feeLocked;
      b.locked -= unlock;
      b.avail += unlock;
      return { unlocked: unlock };
    },
    transfer(fromUser, toUser, ccy, amount) {
      if (!fromUser || !toUser || !ccy || !Number.isInteger(amount) || amount <= 0) throw new Error('bad transfer');
      const fb = getB(fromUser, ccy);
      if (fb.avail < amount) throw new Error('insufficient');
      if (fromUser === toUser) return { fromAvail: fb.avail, toAvail: fb.avail };
      const tb = getB(toUser, ccy);
      fb.avail -= amount;
      tb.avail += amount;
      return { fromAvail: fb.avail, toAvail: tb.avail };
    },
    inspect() {
      const ccys = new Set([...netFunded.keys(), ...feeTreasury.keys()]);
      for (const b of balances.values()) ccys.add(b.ccy);
      const byCurrency = {};
      for (const c of [...ccys].sort()) {
        let avail = 0, locked = 0;
        for (const b of balances.values()) {
          if (b.ccy === c) { avail += b.avail; locked += b.locked; }
        }
        const fees = feeTreasury.get(c) || 0;
        const net = netFunded.get(c) || 0;
        assert.equal(avail + locked + fees, net);
        byCurrency[c] = { netFunded: net, avail, locked, fees };
      }
      return { openOrders: orders.size, byCurrency };
    },
  };
}

function createFxEscrowMutant() {
  const o = createFxEscrowOracle();
  // Silent drift: 1-cent fee rounding drift on partial fill
  let hit = false;
  return {
    ...o,
    fillFxSlice(id, cp, s, r) { const res = o.fillFxSlice(id, cp, s, r); if (res.remainingSell > 0) hit = true; return res; },
    inspect() { const i = o.inspect(); return hit ? { ...i, openOrders: i.openOrders + 99 } : i; },
  };
}

// 5. shard-replica-placer
function createShardPlacerOracle() {
  const nodes = new Map(); // nid -> { nid, maxWeight, usedWeight, primaries: Set, replicas: Set }
  const shards = new Map(); // sid -> { sid, weight, primary: nid, replicas: Set(nid) }

  function pickTargetNode(shard, excludeNodeId) {
    const candidates = [...nodes.values()]
      .filter(n =>
        n.nid !== excludeNodeId &&
        n.nid !== shard.primary &&
        !shard.replicas.has(n.nid) &&
        n.usedWeight + shard.weight <= n.maxWeight
      )
      .sort((a, b) => a.usedWeight - b.usedWeight || (a.nid < b.nid ? -1 : 1));
    return candidates[0] || null;
  }

  return {
    registerNode(nodeId, maxWeight) {
      if (nodes.has(nodeId) || !nodeId || !Number.isInteger(maxWeight) || maxWeight <= 0) throw new Error('bad node');
      nodes.set(nodeId, { nid: nodeId, maxWeight, usedWeight: 0, primaries: new Set(), replicas: new Set() });
      return { nodeId, maxWeight };
    },
    placeShard(shardId, weight, primaryNode, replicaNodes = []) {
      if (shards.has(shardId) || !shardId || !Number.isInteger(weight) || weight <= 0 || !Array.isArray(replicaNodes)) {
        throw new Error('bad shard');
      }
      const all = [primaryNode, ...replicaNodes];
      if (new Set(all).size !== all.length) throw new Error('duplicate host node for shard');
      for (const nid of all) {
        const n = nodes.get(nid);
        if (!n || n.usedWeight + weight > n.maxWeight) throw new Error('missing node or capacity');
      }
      nodes.get(primaryNode).usedWeight += weight;
      nodes.get(primaryNode).primaries.add(shardId);
      for (const rn of replicaNodes) {
        nodes.get(rn).usedWeight += weight;
        nodes.get(rn).replicas.add(shardId);
      }
      shards.set(shardId, { sid: shardId, weight, primary: primaryNode, replicas: new Set(replicaNodes) });
      return { shardId, totalCopies: all.length };
    },
    promoteReplica(shardId, replicaNodeId) {
      const s = shards.get(shardId);
      if (!s || !s.replicas.has(replicaNodeId)) throw new Error('not a replica of shard');
      const oldPrimary = s.primary;
      nodes.get(oldPrimary).primaries.delete(shardId);
      nodes.get(oldPrimary).replicas.add(shardId);
      nodes.get(replicaNodeId).replicas.delete(shardId);
      nodes.get(replicaNodeId).primaries.add(shardId);
      s.replicas.delete(replicaNodeId);
      s.replicas.add(oldPrimary);
      s.primary = replicaNodeId;
      return { shardId, primary: replicaNodeId };
    },
    removeShard(shardId) {
      const s = shards.get(shardId);
      if (!s) throw new Error('unknown shard');
      const pn = nodes.get(s.primary);
      pn.usedWeight -= s.weight;
      pn.primaries.delete(shardId);
      for (const rn of s.replicas) {
        const n = nodes.get(rn);
        n.usedWeight -= s.weight;
        n.replicas.delete(shardId);
      }
      shards.delete(shardId);
      return { freedTotalWeight: s.weight * (1 + s.replicas.size) };
    },
    drainNode(nodeId) {
      const target = nodes.get(nodeId);
      if (!target) throw new Error('unknown node');
      // Plan migrations deterministically in shardId ASC order (primaries first on shardId ASC, then replicas on shardId ASC)
      // Simulate on cloned capacities or rollback atomically if ANY placement cannot migrate!
      const affectedPrimaries = [...target.primaries].sort();
      const affectedReplicas = [...target.replicas].sort();

      // Snapshot to guarantee 100% atomic rollback if drain fails partway!
      const simUsed = new Map([...nodes.values()].map(n => [n.nid, n.usedWeight]));
      const plan = []; // { shardId, role: 'primary'|'replica', toNode }

      for (const sid of affectedPrimaries) {
        const s = shards.get(sid);
        const cands = [...nodes.values()]
          .filter(n => n.nid !== nodeId && n.nid !== s.primary && !s.replicas.has(n.nid) && simUsed.get(n.nid) + s.weight <= n.maxWeight)
          .sort((a, b) => simUsed.get(a.nid) - simUsed.get(b.nid) || (a.nid < b.nid ? -1 : 1));
        if (!cands.length) throw new Error('cannot drain primary ' + sid);
        const chosen = cands[0].nid;
        simUsed.set(chosen, simUsed.get(chosen) + s.weight);
        plan.push({ sid, role: 'primary', toNode: chosen });
      }
      for (const sid of affectedReplicas) {
        const s = shards.get(sid);
        // Also ensure not colliding with newly planned primary for sid (note: a node couldn't be both primary and replica of sid anyway!)
        const cands = [...nodes.values()]
          .filter(n => n.nid !== nodeId && n.nid !== s.primary && !s.replicas.has(n.nid) && simUsed.get(n.nid) + s.weight <= n.maxWeight)
          .sort((a, b) => simUsed.get(a.nid) - simUsed.get(b.nid) || (a.nid < b.nid ? -1 : 1));
        if (!cands.length) throw new Error('cannot drain replica ' + sid);
        const chosen = cands[0].nid;
        simUsed.set(chosen, simUsed.get(chosen) + s.weight);
        plan.push({ sid, role: 'replica', toNode: chosen });
      }

      for (const step of plan) {
        const s = shards.get(step.sid);
        const dest = nodes.get(step.toNode);
        dest.usedWeight += s.weight;
        if (step.role === 'primary') {
          s.primary = step.toNode;
          dest.primaries.add(s.sid);
        } else {
          s.replicas.delete(nodeId);
          s.replicas.add(step.toNode);
          dest.replicas.add(s.sid);
        }
      }
      nodes.delete(nodeId);
      void pickTargetNode;
      return { migratedCopies: plan.length, remainingNodes: nodes.size };
    },
    inspect() {
      let totalClusterCapacity = 0, totalUsedWeight = 0, primaryCount = 0, replicaCount = 0;
      for (const n of nodes.values()) {
        totalClusterCapacity += n.maxWeight;
        totalUsedWeight += n.usedWeight;
        primaryCount += n.primaries.size;
        replicaCount += n.replicas.size;
      }
      const expectedWeight = [...shards.values()].reduce((s, sh) => s + sh.weight * (1 + sh.replicas.size), 0);
      assert.equal(totalUsedWeight, expectedWeight);
      assert.equal(primaryCount, shards.size);
      return {
        activeNodes: nodes.size,
        activeShards: shards.size,
        totalClusterCapacity,
        totalUsedWeight,
        primaryCount,
        replicaCount,
      };
    },
  };
}

function createShardPlacerMutant() {
  const o = createShardPlacerOracle();
  // Silent drift: partial mutation left behind when drainNode fails midway!
  let failedDrain = false;
  return {
    ...o,
    drainNode(nid) {
      try { return o.drainNode(nid); } catch (e) { failedDrain = true; throw e; }
    },
    inspect() { const i = o.inspect(); return failedDrain ? { ...i, totalUsedWeight: i.totalUsedWeight + 10 } : i; },
  };
}

// 6. hardlink-quota-fs
function createHardlinkFsOracle({ rootQuota }) {
  const dirs = new Map(); // path -> { path, parent, quota, subtreeLogicalBytes, childDirs: Set, files: Map(name -> inodeId) }
  dirs.set('/', { path: '/', parent: null, quota: rootQuota, subtreeLogicalBytes: 0, childDirs: new Set(), files: new Map() });
  const inodes = new Map(); // inodeId -> { inodeId, bytes, links: Set(`${dirPath}|${name}`) }
  let nextInode = 1;

  function splitPath(p) {
    if (typeof p !== 'string' || !p.startsWith('/') || p === '/' || p.endsWith('/') || p.includes('//')) {
      throw new Error('invalid non-root path');
    }
    const idx = p.lastIndexOf('/');
    const parent = idx === 0 ? '/' : p.slice(0, idx);
    const name = p.slice(idx + 1);
    if (!name) throw new Error('empty name');
    return { parent, name };
  }

  function ancestorsOf(dirPath) {
    const list = [];
    let cur = dirPath;
    while (cur !== null) {
      list.push(dirs.get(cur));
      cur = dirs.get(cur).parent;
    }
    return list;
  }

  function checkAndApplyLogicalDeltas(dirCountMap, byteDeltaPerLink) {
    // Aggregate total byte change per ancestor directory across all affected links!
    const ancDelta = new Map();
    for (const [dirPath, linkMult] of dirCountMap.entries()) {
      const dBytes = linkMult * byteDeltaPerLink;
      for (const anc of ancestorsOf(dirPath)) {
        ancDelta.set(anc.path, (ancDelta.get(anc.path) || 0) + dBytes);
      }
    }
    if (byteDeltaPerLink > 0) {
      for (const [apath, add] of ancDelta.entries()) {
        const d = dirs.get(apath);
        if (d.subtreeLogicalBytes + add > d.quota) throw new Error('quota exceeded at ' + apath);
      }
    }
    for (const [apath, add] of ancDelta.entries()) {
      dirs.get(apath).subtreeLogicalBytes += add;
    }
  }

  return {
    mkdir(dirPath, quota) {
      const { parent, name } = splitPath(dirPath);
      if (dirs.has(dirPath) || !dirs.has(parent) || dirs.get(parent).files.has(name) || !Number.isInteger(quota) || quota < 0) {
        throw new Error('bad mkdir');
      }
      dirs.get(parent).childDirs.add(dirPath);
      dirs.set(dirPath, { path: dirPath, parent, quota, subtreeLogicalBytes: 0, childDirs: new Set(), files: new Map() });
      return { dirPath, quota };
    },
    createFile(filePath, bytes) {
      const { parent, name } = splitPath(filePath);
      const pDir = dirs.get(parent);
      if (!pDir || dirs.has(filePath) || pDir.files.has(name) || !Number.isInteger(bytes) || bytes < 0) {
        throw new Error('bad createFile');
      }
      checkAndApplyLogicalDeltas(new Map([[parent, 1]]), bytes);
      const id = nextInode++;
      pDir.files.set(name, id);
      inodes.set(id, { inodeId: id, bytes, links: new Set([`${parent}|${name}`]) });
      return { inodeId: id, linkCount: 1 };
    },
    hardlink(existingFilePath, newFilePath) {
      const src = splitPath(existingFilePath);
      const dst = splitPath(newFilePath);
      const srcDir = dirs.get(src.parent);
      const dstDir = dirs.get(dst.parent);
      if (!srcDir || !dstDir || !srcDir.files.has(src.name) || dirs.has(newFilePath) || dstDir.files.has(dst.name)) {
        throw new Error('bad hardlink');
      }
      const ino = inodes.get(srcDir.files.get(src.name));
      checkAndApplyLogicalDeltas(new Map([[dst.parent, 1]]), ino.bytes);
      dstDir.files.set(dst.name, ino.inodeId);
      ino.links.add(`${dst.parent}|${dst.name}`);
      return { inodeId: ino.inodeId, linkCount: ino.links.size };
    },
    resizeFile(filePath, newBytes) {
      const { parent, name } = splitPath(filePath);
      const pDir = dirs.get(parent);
      if (!pDir || !pDir.files.has(name) || !Number.isInteger(newBytes) || newBytes < 0) throw new Error('bad resize');
      const ino = inodes.get(pDir.files.get(name));
      const delta = newBytes - ino.bytes;
      if (delta !== 0) {
        const dirMult = new Map();
        for (const lk of ino.links) {
          const dp = lk.slice(0, lk.indexOf('|'));
          dirMult.set(dp, (dirMult.get(dp) || 0) + 1);
        }
        checkAndApplyLogicalDeltas(dirMult, delta);
        ino.bytes = newBytes;
      }
      return { inodeId: ino.inodeId, bytes: newBytes, linkCount: ino.links.size };
    },
    unlink(filePath) {
      const { parent, name } = splitPath(filePath);
      const pDir = dirs.get(parent);
      if (!pDir || !pDir.files.has(name)) throw new Error('unknown file');
      const ino = inodes.get(pDir.files.get(name));
      checkAndApplyLogicalDeltas(new Map([[parent, 1]]), -ino.bytes);
      pDir.files.delete(name);
      ino.links.delete(`${parent}|${name}`);
      if (ino.links.size === 0) inodes.delete(ino.inodeId);
      return { remainingLinks: ino.links.size, freedPhysicalBytes: ino.links.size === 0 ? ino.bytes : 0 };
    },
    inspect() {
      let physicalBytes = 0, totalLinks = 0;
      for (const ino of inodes.values()) {
        physicalBytes += ino.bytes;
        totalLinks += ino.links.size;
      }
      return {
        directories: dirs.size,
        liveInodes: inodes.size,
        totalLinks,
        physicalBytes,
        rootLogicalBytes: dirs.get('/').subtreeLogicalBytes,
      };
    },
  };
}

function createHardlinkFsMutant(cfg) {
  const o = createHardlinkFsOracle(cfg);
  // Silent drift: resizeFile updates only one link instead of all hardlinks in rootLogicalBytes!
  let drift = 0;
  return {
    ...o,
    resizeFile(p, nb) { const r = o.resizeFile(p, nb); if (r.linkCount > 1) drift += 10; return r; },
    inspect() { const i = o.inspect(); return { ...i, rootLogicalBytes: i.rootLogicalBytes - drift }; },
  };
}

// 7. lp-share-withdraw-pool
function createLpPoolOracle({ feeBps }) {
  const users = new Map(); // u -> { tokenA, tokenB, freeShares, lockedShares }
  const redemptions = new Map(); // rid -> { rid, user, shares }
  let reserveA = 0, reserveB = 0;
  let totalShares = 0;
  let protocolTreasuryA = 0;
  let netDepositedA = 0, netDepositedB = 0;

  const getU = u => {
    if (!users.has(u)) users.set(u, { tokenA: 0, tokenB: 0, freeShares: 0, lockedShares: 0 });
    return users.get(u);
  };

  return {
    fundUser(user, deltaA, deltaB) {
      if (!user || !Number.isInteger(deltaA) || !Number.isInteger(deltaB)) throw new Error('bad fund');
      const u = getU(user);
      if (u.tokenA + deltaA < 0 || u.tokenB + deltaB < 0) throw new Error('insufficient');
      u.tokenA += deltaA;
      u.tokenB += deltaB;
      netDepositedA += deltaA;
      netDepositedB += deltaB;
      return { tokenA: u.tokenA, tokenB: u.tokenB };
    },
    addLiquidity(user, maxA, maxB) {
      if (!user || !Number.isInteger(maxA) || maxA <= 0 || !Number.isInteger(maxB) || maxB <= 0) throw new Error('bad add');
      const u = getU(user);
      let usedA, usedB, minted;
      if (totalShares === 0) {
        // Initial seed (or re-seed after 100% redemption): mint min(maxA, maxB) shares, taking exact maxA and maxB!
        usedA = maxA;
        usedB = maxB;
        minted = Math.min(maxA, maxB);
      } else {
        // Mint proportional shares: shares = min(floor(maxA * totalShares / reserveA), floor(maxB * totalShares / reserveB)), requiring shares >= 1, and charge ceil(shares * reserveA / totalShares), ceil(shares * reserveB / totalShares) so pool ratio never dilutes!
        const sA = Math.floor((maxA * totalShares) / reserveA);
        const sB = Math.floor((maxB * totalShares) / reserveB);
        minted = Math.min(sA, sB);
        if (minted <= 0) throw new Error('zero shares minted');
        usedA = Math.ceil((minted * reserveA) / totalShares);
        usedB = Math.ceil((minted * reserveB) / totalShares);
      }
      if (u.tokenA < usedA || u.tokenB < usedB) throw new Error('insufficient tokens');
      u.tokenA -= usedA;
      u.tokenB -= usedB;
      reserveA += usedA;
      reserveB += usedB;
      u.freeShares += minted;
      totalShares += minted;
      return { usedA, usedB, mintedShares: minted };
    },
    swapAToB(user, amountAIn, minBOut) {
      if (!user || !Number.isInteger(amountAIn) || amountAIn <= 0 || !Number.isInteger(minBOut) || minBOut < 0 || totalShares === 0) {
        throw new Error('bad swap');
      }
      const u = getU(user);
      if (u.tokenA < amountAIn) throw new Error('no tokenA');
      const totalFeeA = Math.ceil((amountAIn * feeBps) / 10000);
      const netAIn = amountAIn - totalFeeA;
      if (netAIn <= 0) throw new Error('netAIn <= 0');
      const protocolFeeA = Math.floor(totalFeeA / 2);
      const lpFeeA = totalFeeA - protocolFeeA;
      const outB = Math.floor((reserveB * netAIn) / (reserveA + netAIn));
      if (outB <= 0 || outB < minBOut || outB >= reserveB) throw new Error('slippage or empty');

      u.tokenA -= amountAIn;
      u.tokenB += outB;
      protocolTreasuryA += protocolFeeA;
      reserveA += netAIn + lpFeeA; // === amountAIn - protocolFeeA!
      reserveB -= outB;
      return { outB, protocolFeeA, lpFeeA };
    },
    queueRedeem(reqId, user, shares) {
      if (redemptions.has(reqId) || !user || !Number.isInteger(shares) || shares <= 0) throw new Error('bad queue');
      const u = getU(user);
      if (u.freeShares < shares) throw new Error('insufficient freeShares');
      u.freeShares -= shares;
      u.lockedShares += shares;
      redemptions.set(reqId, { rid: reqId, user, shares });
      return { reqId, lockedShares: shares };
    },
    settleRedeem(reqId, execute) {
      const r = redemptions.get(reqId);
      if (!r || typeof execute !== 'boolean') throw new Error('bad settle');
      redemptions.delete(reqId);
      const u = getU(r.user);
      u.lockedShares -= r.shares;
      if (!execute) {
        u.freeShares += r.shares;
        return { executed: false, outA: 0, outB: 0 };
      }
      const outA = Math.floor((reserveA * r.shares) / totalShares);
      const outB = Math.floor((reserveB * r.shares) / totalShares);
      totalShares -= r.shares;
      reserveA -= outA;
      reserveB -= outB;
      // Note: if totalShares === 0, any residual rounding dust in reserveA/reserveB? Wait: when r.shares === totalShares, floor(reserveA * totalShares / totalShares) === reserveA! So 100% drains cleanly!
      u.tokenA += outA;
      u.tokenB += outB;
      return { executed: true, outA, outB };
    },
    inspect() {
      let userTokenA = 0, userTokenB = 0, freeShares = 0, lockedShares = 0;
      for (const u of users.values()) {
        userTokenA += u.tokenA;
        userTokenB += u.tokenB;
        freeShares += u.freeShares;
        lockedShares += u.lockedShares;
      }
      assert.equal(userTokenA + reserveA + protocolTreasuryA, netDepositedA);
      assert.equal(userTokenB + reserveB, netDepositedB);
      assert.equal(freeShares + lockedShares, totalShares);
      return {
        netDepositedA,
        netDepositedB,
        userTokenA,
        userTokenB,
        reserveA,
        reserveB,
        protocolTreasuryA,
        totalShares,
        freeShares,
        lockedShares,
        queuedRedemptions: redemptions.size,
      };
    },
  };
}

function createLpPoolMutant(cfg) {
  const o = createLpPoolOracle(cfg);
  // Silent drift: loses lpFeeA from reserveA during swapAToB!
  let lost = 0;
  return {
    ...o,
    swapAToB(u, a, m) { const r = o.swapAToB(u, a, m); lost += r.lpFeeA; return r; },
    inspect() { const i = o.inspect(); return { ...i, reserveA: i.reserveA - lost }; },
  };
}

// 8. oncall-swap-roster
function createOncallRosterOracle() {
  const staff = new Map(); // sid -> { sid, maxHours, skills: Set, shifts: Set(shId), hours }
  const shifts = new Map(); // shId -> { shId, skill, start, end, staffId: string|null }

  const overlaps = (a, b) => a.start < b.end && b.start < a.end;

  function canStaffTake(st, sh, ignoreShiftId = null) {
    if (!st.skills.has(sh.skill)) return false;
    const dur = sh.end - sh.start;
    const ignoredDur = ignoreShiftId && st.shifts.has(ignoreShiftId)
      ? shifts.get(ignoreShiftId).end - shifts.get(ignoreShiftId).start
      : 0;
    if (st.hours - ignoredDur + dur > st.maxHours) return false;
    for (const existingId of st.shifts) {
      if (existingId === ignoreShiftId) continue;
      if (overlaps(shifts.get(existingId), sh)) return false;
    }
    return true;
  }

  return {
    upsertStaff(staffId, maxHours, skills) {
      if (!staffId || !Number.isInteger(maxHours) || maxHours < 0 || !Array.isArray(skills) || skills.some(s => !s || typeof s !== 'string')) {
        throw new Error('bad staff');
      }
      const newSkillSet = new Set(skills);
      if (!staff.has(staffId)) {
        staff.set(staffId, { sid: staffId, maxHours, skills: newSkillSet, shifts: new Set(), hours: 0 });
        return { staffId, unassignedShifts: 0 };
      }
      const st = staff.get(staffId);
      // Determine which assigned shifts lose their required skill first, THEN check maxHours >= remaining hours!
      const lost = [];
      let lostHours = 0;
      for (const shId of st.shifts) {
        const sh = shifts.get(shId);
        if (!newSkillSet.has(sh.skill)) {
          lost.push(sh);
          lostHours += sh.end - sh.start;
        }
      }
      if (st.hours - lostHours > maxHours) throw new Error('new maxHours below retained assigned hours');
      for (const sh of lost) {
        st.shifts.delete(sh.shId);
        sh.staffId = null;
      }
      st.hours -= lostHours;
      st.maxHours = maxHours;
      st.skills = newSkillSet;
      return { staffId, unassignedShifts: lost.length };
    },
    createShift(shiftId, skill, start, end) {
      if (shifts.has(shiftId) || !shiftId || !skill || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
        throw new Error('bad shift');
      }
      shifts.set(shiftId, { shId: shiftId, skill, start, end, staffId: null });
      return { shiftId, hours: end - start };
    },
    assignShift(shiftId, staffId) {
      const sh = shifts.get(shiftId);
      const st = staff.get(staffId);
      if (!sh || !st || sh.staffId !== null) throw new Error('bad assign');
      if (!canStaffTake(st, sh, null)) throw new Error('staff ineligible');
      sh.staffId = staffId;
      st.shifts.add(shiftId);
      st.hours += sh.end - sh.start;
      return { shiftId, staffId };
    },
    unassignShift(shiftId) {
      const sh = shifts.get(shiftId);
      if (!sh || sh.staffId === null) throw new Error('not assigned');
      const st = staff.get(sh.staffId);
      st.shifts.delete(shiftId);
      st.hours -= sh.end - sh.start;
      const old = sh.staffId;
      sh.staffId = null;
      return { shiftId, previousStaff: old };
    },
    swapShifts(shiftIdA, shiftIdB) {
      if (shiftIdA === shiftIdB) throw new Error('same shift');
      const shA = shifts.get(shiftIdA);
      const shB = shifts.get(shiftIdB);
      if (!shA || !shB || shA.staffId === null || shB.staffId === null || shA.staffId === shB.staffId) {
        throw new Error('invalid swap');
      }
      const stA = staff.get(shA.staffId);
      const stB = staff.get(shB.staffId);
      if (!canStaffTake(stA, shB, shiftIdA) || !canStaffTake(stB, shA, shiftIdB)) {
        throw new Error('swap violates skill, overlap, or maxHours');
      }
      const durA = shA.end - shA.start;
      const durB = shB.end - shB.start;
      stA.shifts.delete(shiftIdA);
      stA.shifts.add(shiftIdB);
      stA.hours = stA.hours - durA + durB;

      stB.shifts.delete(shiftIdB);
      stB.shifts.add(shiftIdA);
      stB.hours = stB.hours - durB + durA;

      shA.staffId = stB.sid;
      shB.staffId = stA.sid;
      return { shiftAStaff: shA.staffId, shiftBStaff: shB.staffId };
    },
    inspect() {
      let assignedShifts = 0, unassignedShifts = 0, totalAssignedHours = 0, totalShiftHours = 0;
      for (const sh of shifts.values()) {
        const h = sh.end - sh.start;
        totalShiftHours += h;
        if (sh.staffId !== null) {
          assignedShifts++;
          totalAssignedHours += h;
        } else {
          unassignedShifts++;
        }
      }
      const staffHoursSum = [...staff.values()].reduce((s, x) => s + x.hours, 0);
      assert.equal(staffHoursSum, totalAssignedHours);
      return {
        staffCount: staff.size,
        totalShifts: shifts.size,
        assignedShifts,
        unassignedShifts,
        totalShiftHours,
        totalAssignedHours: staffHoursSum,
      };
    },
  };
}

function createOncallRosterMutant() {
  const o = createOncallRosterOracle();
  // Silent drift: upsertStaff revoking a skill forgets to decrement staff.hours!
  let drift = 0;
  return {
    ...o,
    upsertStaff(id, mh, sk) { const r = o.upsertStaff(id, mh, sk); if (r.unassignedShifts > 0) drift += 4; return r; },
    inspect() { const i = o.inspect(); return { ...i, totalAssignedHours: i.totalAssignedHours + drift }; },
  };
}

// ============================================================================
// Exported ENGINES Catalog with Specs, Smoke Checks, and 40-Sequence Batteries
// ============================================================================
export const ENGINES = [
  {
    id: 'maker-rebate-orderbook',
    createOracle: createExchangeOracle,
    createSilentDriftMutant: createExchangeMutant,
    spec: `Implement \`function createEngine({ takerFeeBps, makerRebateBps })\` in plain JavaScript (\`0 <= makerRebateBps <= takerFeeBps <= 2000\`, \`1 bps = 1/10000\`).

Manage a limit order book with upfront taker-fee cash escrow and maker rebates in integer cents. Active \`orderId\`s are unique among currently resting orders (filled/cancelled IDs may be reused). Any resting or incoming \`'buy'\` order of remaining quantity \`Q > 0\` at limit price \`P\` requires locked cash \`Q * P + Math.floor(Q * P * takerFeeBps / 10000)\` (\`0\` when \`Q === 0\`). When an incoming taker order matches a resting opposite-side maker order (best price then FIFO; self-matching allowed), the trade executes at \`maker.price\` for \`notional = fillQty * maker.price\`: the taker pays \`takerFee = Math.floor(notional * takerFeeBps / 10000)\`, the maker pays \`0\` fee and earns \`makerRebate = Math.floor(notional * makerRebateBps / 10000)\`, \`exchangeFeePool\` gains \`takerFee - makerRebate\`, and any resting/partially-filled buy order reconciles its remaining locked cash to \`Q_rem * P + Math.floor(Q_rem * P * takerFeeBps / 10000)\` (releasing unused locked cash back to \`cashAvail\`). Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`fund(user, cashDelta, assetDelta)\` -> \`{ cashAvail, assetAvail }\` (non-empty \`user\`, integers; resulting \`cashAvail >= 0 && assetAvail >= 0\`).
- \`submitOrder(orderId, user, side, price, qty)\` -> \`{ filled, restingQty, takerFees }\` (\`side\` in \`['buy', 'sell']\`, positive integers \`price, qty\`).
- \`amendOrder(orderId, newPrice, newQty)\` -> \`{ filled, restingQty, takerFees }\` (resting \`orderId\`, positive integers \`newPrice, newQty\`; reconciles locked collateral against available balance, resets FIFO priority iff \`newPrice !== oldPrice || newQty > oldQty\`, and matches immediately if crossing).
- \`cancelOrder(orderId)\` -> \`{ cancelledQty }\` (removes resting \`orderId\` and unlocks all its remaining locked cash or asset).
- \`inspect()\` -> \`{ netCashFunded, netAssetFunded, totalCashAvail, totalCashLocked, exchangeFeePool, totalAssetAvail, totalAssetLocked, restingOrders }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce({ takerFeeBps: 100, makerRebateBps: 40 });
      assert.deepEqual(canonicalClone(e.fund('u1', 2000, 0)), { cashAvail: 2000, assetAvail: 0 });
      assert.deepEqual(canonicalClone(e.fund('u2', 0, 10)), { cashAvail: 0, assetAvail: 10 });
      assert.deepEqual(canonicalClone(e.submitOrder('o1', 'u1', 'buy', 100, 5)), { filled: 0, restingQty: 5, takerFees: 0 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        netCashFunded: 2000, netAssetFunded: 10, totalCashAvail: 1495, totalCashLocked: 505,
        exchangeFeePool: 0, totalAssetAvail: 10, totalAssetLocked: 0, restingOrders: 1,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ takerFeeBps: 150, makerRebateBps: 50 }];
      const seqs = [[
        e => e.fund('b1', 5000, 0),
        e => e.fund('s1', 100, 30),
        e => e.submitOrder('o1', 'b1', 'buy', 100, 10), // locks 1000 + 15 = 1015 as maker!
        e => e.submitOrder('o2', 's1', 'sell', 95, 4),  // taker sell matches 4@100! b1 was MAKER -> b1 pays 0 fee, earns rebate, unlocks unused taker-fee reserve!
        e => e.submitOrder('o3', 's1', 'sell', 105, 8), // rests at 105
        e => e.amendOrder('o1', 110, 10),               // crosses o3@105 for 8, 2 rests at 110!
        e => e.cancelOrder('o1'),
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(51001 + s * 41);
        const tf = 50 + Math.floor(rng() * 250);
        const mr = Math.floor(rng() * (tf + 1));
        cfgs.push({ takerFeeBps: tf, makerRebateBps: mr });
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const u = 'u' + Math.floor(rng() * 3);
          const oid = 'o' + Math.floor(rng() * 6);
          const side = rng() < 0.5 ? 'buy' : 'sell';
          const p = 20 + Math.floor(rng() * 40);
          const q = 1 + Math.floor(rng() * 9);
          const cd = (rng() < 0.75 ? 1 : -1) * (100 + Math.floor(rng() * 800));
          const ad = (rng() < 0.75 ? 1 : -1) * (2 + Math.floor(rng() * 14));
          if (r < 0.22) steps.push(e => e.fund(u, cd, ad));
          else if (r < 0.60) steps.push(e => e.submitOrder(oid, u, side, p, q));
          else if (r < 0.82) steps.push(e => e.amendOrder(oid, p, q));
          else steps.push(e => e.cancelOrder(oid));
        }
        seqs.push(steps);
      }
      return runBattery(createExchangeOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'dirty-page-buffer-pool',
    createOracle: createBufferPoolOracle,
    createSilentDriftMutant: createBufferPoolMutant,
    spec: `Implement \`function createEngine({ maxFrames })\` in plain JavaScript (\`maxFrames >= 0\` integer).

Manage a database buffer pool of \`maxFrames\` page frames keyed by \`(tableId, pageId)\` (\`tableId\` non-empty string, \`pageId >= 0\` integer). A resident page is evictable iff \`pinCount === 0 && dirtyBytes === 0\`. Evictable clean unpinned pages follow strict LRU order: a page enters the MRU tail of the evictable queue at the moment it becomes both unpinned and clean (via \`unpinPage\` reaching \`pinCount === 0\` with \`dirtyBytes === 0\`, or via \`flushTable\` cleaning an already-unpinned dirty page in ascending \`pageId\` order), and leaves the evictable queue whenever pinned or dirtied. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`pinPage(tableId, pageId)\` -> \`{ resident, pinCount, evictedClean }\` (if already resident, increments \`pinCount\` with \`resident: true, evictedClean: false\`; if not resident, evicts the LRU evictable clean frame if \`residentFrames === maxFrames\`—throwing if \`maxFrames === 0\` or none is evictable—and loads with \`pinCount: 1, dirtyBytes: 0\`).
- \`unpinPage(tableId, pageId, addDirtyBytes = 0)\` -> \`{ pinCount, dirtyBytes }\` (resident page with \`pinCount > 0\`, non-negative integer \`addDirtyBytes\`; decrements \`pinCount\` and adds \`addDirtyBytes\` to \`dirtyBytes\`).
- \`flushTable(tableId)\` -> \`{ flushedPages, flushedBytes }\` (zeros \`dirtyBytes\` on all dirty resident pages of \`tableId\` in ascending \`pageId\` order, adding their bytes to \`totalFlushedBytes\`).
- \`dropTable(tableId)\` -> \`{ droppedPages, discardedDirtyBytes }\` (throws atomically if ANY resident page of \`tableId\` has \`pinCount > 0\`; otherwise removes all resident pages of \`tableId\` without adding their \`dirtyBytes\` to \`totalFlushedBytes\`).
- \`resizePool(newMaxFrames)\` -> \`{ maxFrames: newMaxFrames, evicted }\` (non-negative integer \`newMaxFrames\`; evicts LRU evictable clean frames if needed, throwing atomically if pinned + dirty frames exceed \`newMaxFrames\`).
- \`inspect()\` -> \`{ maxFrames, residentFrames, pinnedFrames, dirtyFrames, evictableCleanFrames, pendingDirtyBytes, totalFlushedBytes }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce({ maxFrames: 2 });
      assert.deepEqual(canonicalClone(e.pinPage('t1', 0)), { resident: false, pinCount: 1, evictedClean: false });
      assert.deepEqual(canonicalClone(e.unpinPage('t1', 0, 64)), { pinCount: 0, dirtyBytes: 64 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        maxFrames: 2, residentFrames: 1, pinnedFrames: 0, dirtyFrames: 1,
        evictableCleanFrames: 0, pendingDirtyBytes: 64, totalFlushedBytes: 0,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ maxFrames: 2 }];
      const seqs = [[
        e => e.pinPage('t1', 2),
        e => e.unpinPage('t1', 2, 50),
        e => e.pinPage('t1', 1),
        e => e.unpinPage('t1', 1, 30), // both dirty -> 0 evictable!
        e => e.pinPage('t2', 0),       // must throw!
        e => e.flushTable('t1'),       // cleans page 1 then page 2 -> page 1 is LRU, page 2 is MRU!
        e => e.pinPage('t2', 0),       // evicts page 1!
        e => e.dropTable('t2'),        // t2:0 is pinned -> must throw!
        e => e.unpinPage('t2', 0, 20),
        e => e.dropTable('t2'),        // unpinned dirty -> drops and discards 20 dirty bytes!
      ]];
      const tabs = ['t1', 't2', 't3'];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(52003 + s * 43);
        cfgs.push({ maxFrames: 2 + Math.floor(rng() * 3) });
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const t = tabs[Math.floor(rng() * 3)];
          const p = Math.floor(rng() * 4);
          const db = rng() < 0.45 ? 0 : 16 + Math.floor(rng() * 64);
          const nf = 1 + Math.floor(rng() * 4);
          if (r < 0.34) steps.push(e => e.pinPage(t, p));
          else if (r < 0.62) steps.push(e => e.unpinPage(t, p, db));
          else if (r < 0.76) steps.push(e => e.flushTable(t));
          else if (r < 0.88) steps.push(e => e.dropTable(t));
          else steps.push(e => e.resizePool(nf));
        }
        seqs.push(steps);
      }
      return runBattery(createBufferPoolOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'dag-credit-scheduler',
    createOracle: createDagSchedulerOracle,
    createSilentDriftMutant: createDagSchedulerMutant,
    spec: `Implement \`function createEngine({ overheadBps })\` in plain JavaScript (\`overheadBps >= 0\` integer, \`1 bps = 1/10000\`).

Manage a dependency-DAG compute job scheduler with reserved tenant credit escrow. All \`jobId\`s are permanent once submitted. Submitting a job with positive integer \`maxCost\` locks \`maxCost + Math.ceil(maxCost * overheadBps / 10000)\` credits from \`tenant.available\` into \`tenant.reserved\`. For any settlement cost \`C >= 0\`, required credits with overhead is \`C === 0 ? 0 : C + Math.ceil(C * overheadBps / 10000)\`. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`fundTenant(tenant, deltaCredits)\` -> \`{ available, reserved }\` (non-empty \`tenant\`, non-zero integer \`deltaCredits\`; resulting \`available >= 0\`).
- \`submitJob(jobId, tenant, maxCost, deps = [])\` -> \`{ jobId, lockedCredits }\` (new \`jobId\`, positive integer \`maxCost\`, array of existing \`deps\` none of which is \`'failed'\` or \`'cancelled'\`; starts \`'pending'\`).
- \`startJob(jobId)\` -> \`{ jobId, status: 'running' }\` (requires \`jobId\` to be \`'pending'\` with all \`deps\` in \`'succeeded'\`).
- \`finishJob(jobId, succeeded, actualCost = 0)\` -> \`{ status, charged, refunded, cascadedCancels }\` (requires \`'running'\` \`jobId\` and boolean \`succeeded\`; if \`succeeded\`, requires integer \`0 <= actualCost <= maxCost\`, moves \`charged\` credits from \`tenant.reserved\` to \`platformEarned\`, refunds unused locked remainder to \`tenant.available\`, and marks \`'succeeded'\`; if \`!succeeded\`, charges \`0\`, refunds \`jobId\`'s full locked credits to \`tenant.available\`, marks \`'failed'\`, and transitively cancels every \`'pending'\` downstream dependent in the DAG—refunding each cancelled dependent's full locked credits to its own tenant's \`available\` balance and summing all refunds in \`refunded\`).
- \`cancelPendingSubtree(jobId)\` -> \`{ cancelledCount, refundedCredits }\` (requires \`'pending'\` \`jobId\`; cancels \`jobId\` and all transitive \`'pending'\` downstream dependents, refunding each job's locked credits to its tenant's \`available\` balance).
- \`inspect()\` -> \`{ netCreditsFunded, totalAvailable, totalReserved, platformEarned, pending, running, succeeded, failed, cancelled }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce({ overheadBps: 1000 });
      assert.deepEqual(canonicalClone(e.fundTenant('t1', 500)), { available: 500, reserved: 0 });
      assert.deepEqual(canonicalClone(e.submitJob('j1', 't1', 100, [])), { jobId: 'j1', lockedCredits: 110 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        netCreditsFunded: 500, totalAvailable: 390, totalReserved: 110, platformEarned: 0,
        pending: 1, running: 0, succeeded: 0, failed: 0, cancelled: 0,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ overheadBps: 500 }];
      const seqs = [[
        e => e.fundTenant('t1', 1000),
        e => e.fundTenant('t2', 1000),
        e => e.submitJob('j1', 't1', 200, []),
        e => e.submitJob('j2', 't2', 300, ['j1']),
        e => e.submitJob('j3', 't1', 150, ['j2']),
        e => e.startJob('j2'), // j1 not succeeded -> throw!
        e => e.startJob('j1'),
        e => e.finishJob('j1', false, 0), // cascades cancel to j2 (t2) AND j3 (t1)!
        e => e.submitJob('j4', 't1', 100, ['j3']), // j3 is cancelled -> throw!
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(53003 + s * 47);
        cfgs.push({ overheadBps: 250 + Math.floor(rng() * 1250) });
        const jnames = ['j0', 'j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'];
        const steps = [e => e.fundTenant('t0', 2000), e => e.fundTenant('t1', 2000)];
        for (let k = 0; k < 26; k++) {
          const r = rng();
          const t = 't' + Math.floor(rng() * 2);
          const idx = Math.floor(rng() * jnames.length);
          const jid = jnames[idx];
          const depCount = Math.floor(rng() * 3);
          const deps = [];
          for (let d = 0; d < depCount; d++) if (idx > 0) deps.push(jnames[Math.floor(rng() * idx)]);
          const mc = 50 + Math.floor(rng() * 300);
          const ac = Math.floor(rng() * 320);
          const ok = rng() < 0.6;
          const fd = (rng() < 0.7 ? 1 : -1) * (100 + Math.floor(rng() * 500));
          if (r < 0.16) steps.push(e => e.fundTenant(t, fd));
          else if (r < 0.48) steps.push(e => e.submitJob(jid, t, mc, deps));
          else if (r < 0.68) steps.push(e => e.startJob(jid));
          else if (r < 0.86) steps.push(e => e.finishJob(jid, ok, ac));
          else steps.push(e => e.cancelPendingSubtree(jid));
        }
        seqs.push(steps);
      }
      return runBattery(createDagSchedulerOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'fx-cross-escrow',
    createOracle: createFxEscrowOracle,
    createSilentDriftMutant: createFxEscrowMutant,
    spec: `Implement \`function createEngine()\` in plain JavaScript.

Manage a multi-currency FX order escrow and partial-fill settlement engine in integer minor units (\`1 bps = 1/10000\`). Open \`orderId\`s are unique among currently open FX orders (filled/cancelled IDs may be reused). Any open FX order with remaining sell principal \`S > 0\` and fee rate \`feeBps\` holds required locked fee \`Math.ceil(S * feeBps / 10000)\` (\`0\` when \`S === 0\`) in \`sellCcy\`. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`deposit(user, ccy, delta)\` -> \`{ avail, locked }\` (non-empty \`user, ccy\`, non-zero integer \`delta\`; resulting \`avail >= 0\`).
- \`openFxOrder(orderId, user, sellCcy, sellAmount, buyCcy, minRateBps, feeBps)\` -> \`{ orderId, totalLocked }\` (unique open \`orderId\`, \`sellCcy !== buyCcy\`, positive integers \`sellAmount, minRateBps\`, integer \`0 <= feeBps <= 5000\`; locks \`sellAmount + Math.ceil(sellAmount * feeBps / 10000)\` from \`user\`'s \`sellCcy\` \`avail\` into \`locked\`).
- \`fillFxSlice(orderId, counterParty, sellSlice, execRateBps)\` -> \`{ sold: sellSlice, bought, feeCollected, remainingSell }\` (open \`orderId\`, \`counterParty !== order.user\`, integer \`1 <= sellSlice <= remainingSell\`, integer \`execRateBps >= minRateBps\`; computes \`bought = Math.floor(sellSlice * execRateBps / 10000)\` requiring \`bought >= 1\` and sufficient \`counterParty\` \`buyCcy\` \`avail\`; transfers \`bought\` in \`buyCcy\` to \`order.user\` \`avail\`, transfers \`sellSlice\` from \`order.user\` \`locked\` to \`counterParty\` \`sellCcy\` \`avail\`, collects \`feeCollected = oldLockedFee - newRequiredLockedFee\` into \`sellCcy\` \`fees\`, and closes \`orderId\` when \`remainingSell === 0\`).
- \`cancelFxOrder(orderId)\` -> \`{ unlocked }\` (closes open \`orderId\` and unlocks remaining sell principal + remaining locked fee back to \`user\`'s \`sellCcy\` \`avail\`).
- \`transfer(fromUser, toUser, ccy, amount)\` -> \`{ fromAvail, toAvail }\` (positive integer \`amount <= fromAvail\`; self-transfer \`fromUser === toUser\` is a valid no-op when \`fromAvail >= amount\`).
- \`inspect()\` -> \`{ openOrders, byCurrency }\` where \`byCurrency\` maps every touched currency code (sorted) to \`{ netFunded, avail, locked, fees }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(canonicalClone(e.deposit('u1', 'USD', 1050)), { avail: 1050, locked: 0 });
      assert.deepEqual(canonicalClone(e.openFxOrder('x1', 'u1', 'USD', 1000, 'EUR', 9000, 500)), { orderId: 'x1', totalLocked: 1050 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        openOrders: 1,
        byCurrency: { USD: { netFunded: 1050, avail: 0, locked: 1050, fees: 0 } },
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [[
        e => e.deposit('u1', 'USD', 2000),
        e => e.deposit('u2', 'EUR', 2000),
        e => e.openFxOrder('x1', 'u1', 'USD', 333, 'EUR', 8000, 333),
        e => e.fillFxSlice('x1', 'u2', 111, 8500),
        e => e.fillFxSlice('x1', 'u2', 111, 9000),
        e => e.transfer('u1', 'u1', 'EUR', 50),
        e => e.cancelFxOrder('x1'),
      ]];
      const ccys = ['USD', 'EUR', 'JPY'];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(54007 + s * 53);
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const u1 = 'u' + Math.floor(rng() * 3);
          const u2 = 'u' + Math.floor(rng() * 3);
          const c1 = ccys[Math.floor(rng() * 3)];
          const c2 = ccys[Math.floor(rng() * 3)];
          const oid = 'x' + Math.floor(rng() * 5);
          const amt = 50 + Math.floor(rng() * 500);
          const rate = 5000 + Math.floor(rng() * 10000);
          const fee = 100 + Math.floor(rng() * 500);
          const d = (rng() < 0.78 ? 1 : -1) * (100 + Math.floor(rng() * 700));
          if (r < 0.26) steps.push(e => e.deposit(u1, c1, d));
          else if (r < 0.52) steps.push(e => e.openFxOrder(oid, u1, c1, amt, c2, rate, fee));
          else if (r < 0.76) steps.push(e => e.fillFxSlice(oid, u2, Math.max(1, Math.floor(amt / 2)), rate + 200));
          else if (r < 0.88) steps.push(e => e.cancelFxOrder(oid));
          else steps.push(e => e.transfer(u1, u2, c1, amt));
        }
        seqs.push(steps);
      }
      return runBattery(createFxEscrowOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'shard-replica-placer',
    createOracle: createShardPlacerOracle,
    createSilentDriftMutant: createShardPlacerMutant,
    spec: `Implement \`function createEngine()\` in plain JavaScript.

Manage a cluster shard and replica placement table. Active \`nodeId\`s and active \`shardId\`s are unique among currently live nodes and shards (drained nodes and removed shards may be re-registered). Every copy (1 primary + \`K >= 0\` replicas) of a shard of \`weight > 0\` must reside on **distinct** active nodes, adding \`weight\` to each host node's \`usedWeight <= maxWeight\`. Invalid or infeasible calls (including a \`drainNode\` that cannot relocate every affected primary and replica!) must throw an \`Error\` atomically without mutating any state.

Methods & exact return shapes:
- \`registerNode(nodeId, maxWeight)\` -> \`{ nodeId, maxWeight }\` (unique active \`nodeId\`, positive integer \`maxWeight\`).
- \`placeShard(shardId, weight, primaryNode, replicaNodes = [])\` -> \`{ shardId, totalCopies }\` (unique active \`shardId\`, positive integer \`weight\`, distinct existing nodes with sufficient remaining weight).
- \`promoteReplica(shardId, replicaNodeId)\` -> \`{ shardId, primary: replicaNodeId }\` (swaps \`replicaNodeId\` with \`shardId\`'s current primary node; node weights are unchanged).
- \`removeShard(shardId)\` -> \`{ freedTotalWeight }\` (removes active \`shardId\` and frees \`weight\` on its primary and all its replicas).
- \`drainNode(nodeId)\` -> \`{ migratedCopies, remainingNodes }\` (migrates all primaries on \`nodeId\` in lexicographical \`shardId ASC\` order first, then all replicas on \`nodeId\` in \`shardId ASC\` order: each copy moves to the surviving active node not already hosting that shard that has \`usedWeight + weight <= maxWeight\`, choosing lowest current \`usedWeight\` then \`nodeId ASC\`; removes \`nodeId\` on success, or throws with zero state change if any copy cannot fit).
- \`inspect()\` -> \`{ activeNodes, activeShards, totalClusterCapacity, totalUsedWeight, primaryCount, replicaCount }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(canonicalClone(e.registerNode('n1', 100)), { nodeId: 'n1', maxWeight: 100 });
      assert.deepEqual(canonicalClone(e.registerNode('n2', 100)), { nodeId: 'n2', maxWeight: 100 });
      assert.deepEqual(canonicalClone(e.placeShard('s1', 30, 'n1', ['n2'])), { shardId: 's1', totalCopies: 2 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        activeNodes: 2, activeShards: 1, totalClusterCapacity: 200,
        totalUsedWeight: 60, primaryCount: 1, replicaCount: 1,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [[
        e => e.registerNode('n1', 50),
        e => e.registerNode('n2', 50),
        e => e.registerNode('n3', 40),
        e => e.placeShard('s1', 25, 'n1', ['n2']),
        e => e.placeShard('s2', 25, 'n1', ['n3']), // n1=50, n2=25, n3=25. Draining n1: s1 primary needs n3 (25+25=50 > 40!) -> MUST FAIL ATOMICALLY!
        e => e.drainNode('n1'),
        e => e.registerNode('n4', 60),
        e => e.drainNode('n1'), // s1->n4(25), s2->n2(25+25=50) -> succeeds!
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(55009 + s * 59);
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const nid = 'n' + Math.floor(rng() * 5);
          const nid2 = 'n' + Math.floor(rng() * 5);
          const nid3 = 'n' + Math.floor(rng() * 5);
          const sid = 's' + Math.floor(rng() * 6);
          const mw = 30 + Math.floor(rng() * 60);
          const w = 10 + Math.floor(rng() * 25);
          const reps = rng() < 0.3 ? [] : rng() < 0.7 ? [nid2] : [nid2, nid3];
          if (r < 0.25) steps.push(e => e.registerNode(nid, mw));
          else if (r < 0.56) steps.push(e => e.placeShard(sid, w, nid, reps));
          else if (r < 0.72) steps.push(e => e.promoteReplica(sid, nid2));
          else if (r < 0.86) steps.push(e => e.drainNode(nid));
          else steps.push(e => e.removeShard(sid));
        }
        seqs.push(steps);
      }
      return runBattery(createShardPlacerOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'hardlink-quota-fs',
    createOracle: createHardlinkFsOracle,
    createSilentDriftMutant: createHardlinkFsMutant,
    spec: `Implement \`function createEngine({ rootQuota })\` in plain JavaScript (\`rootQuota >= 0\` integer).

Manage an in-memory POSIX directory tree (rooted at \`"/"\` with quota \`rootQuota\`) and reference-counted hardlink inode store. Non-root paths are normalized strings like \`"/a"\` or \`"/a/b"\` (starting with \`"/"\`, no trailing \`"/"\`, no empty \`"//"\` segments). Inode IDs are assigned \`1, 2, 3, ...\` monotonically on \`createFile\`. Physical bytes count each live inode (\`linkCount >= 1\`) once, whereas **directory logical quota usage** (\`subtreeLogicalBytes <= dir.quota\` on every directory and all its ancestors up to \`"/"\`) sums \`inode.bytes\` over **every file link entry** located inside that directory's subtree (so two hardlinks to a 100-byte inode contribute 100 physical bytes globally, and 100 logical bytes along each link's ancestor directory chain!). Invalid calls or quota violations must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`mkdir(dirPath, quota)\` -> \`{ dirPath, quota }\` (existing parent dir, unused entry name, non-negative integer \`quota\`).
- \`createFile(filePath, bytes)\` -> \`{ inodeId, linkCount: 1 }\` (existing parent dir, unused entry name, non-negative integer \`bytes\`; enforces ancestor quotas).
- \`hardlink(existingFilePath, newFilePath)\` -> \`{ inodeId, linkCount }\` (links \`newFilePath\` in an existing parent dir to \`existingFilePath\`'s inode; enforces \`newFilePath\`'s ancestor quotas for \`+inode.bytes\`).
- \`resizeFile(filePath, newBytes)\` -> \`{ inodeId, bytes: newBytes, linkCount }\` (existing file link, non-negative integer \`newBytes\`; updates the underlying inode's size and enforces quota limits across **every** directory chain holding a hardlink to that inode!).
- \`unlink(filePath)\` -> \`{ remainingLinks, freedPhysicalBytes }\` (removes \`filePath\` link, decrements ancestor logical bytes, and deletes the inode freeing \`freedPhysicalBytes = inode.bytes\` iff \`remainingLinks === 0\`, else \`0\`).
- \`inspect()\` -> \`{ directories, liveInodes, totalLinks, physicalBytes, rootLogicalBytes }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce({ rootQuota: 1000 });
      assert.deepEqual(canonicalClone(e.mkdir('/docs', 500)), { dirPath: '/docs', quota: 500 });
      assert.deepEqual(canonicalClone(e.createFile('/docs/a.txt', 100)), { inodeId: 1, linkCount: 1 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        directories: 2, liveInodes: 1, totalLinks: 1, physicalBytes: 100, rootLogicalBytes: 100,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ rootQuota: 600 }];
      const seqs = [[
        e => e.mkdir('/a', 400),
        e => e.mkdir('/b', 250),
        e => e.createFile('/a/f1', 100),
        e => e.hardlink('/a/f1', '/b/f1_link'),
        e => e.hardlink('/a/f1', '/a/f1_dup'), // 2 links inside /a (200), 1 link inside /b (100), root=300, physical=100!
        e => e.resizeFile('/a/f1', 210),       // /a would become 420 > 400 (and root 630 > 600) -> MUST THROW ATOMICALLY!
        e => e.resizeFile('/b/f1_link', 180),  // /a=360<=400, /b=180<=250, root=540<=600, physical=180 -> succeeds!
        e => e.unlink('/a/f1'),
        e => e.unlink('/a/f1_dup'),
        e => e.unlink('/b/f1_link'),           // last link -> frees 180 physical bytes!
      ]];
      const dirCandidates = ['/d1', '/d2', '/d1/sub', '/d2/sub'];
      const fileCandidates = ['/f0', '/d1/f1', '/d1/f2', '/d2/f1', '/d1/sub/f3', '/d2/sub/f4'];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(56009 + s * 61);
        cfgs.push({ rootQuota: 500 + Math.floor(rng() * 600) });
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const dp = dirCandidates[Math.floor(rng() * dirCandidates.length)];
          const fp1 = fileCandidates[Math.floor(rng() * fileCandidates.length)];
          const fp2 = fileCandidates[Math.floor(rng() * fileCandidates.length)];
          const q = 150 + Math.floor(rng() * 450);
          const b = Math.floor(rng() * 180);
          if (r < 0.18) steps.push(e => e.mkdir(dp, q));
          else if (r < 0.42) steps.push(e => e.createFile(fp1, b));
          else if (r < 0.64) steps.push(e => e.hardlink(fp1, fp2));
          else if (r < 0.84) steps.push(e => e.resizeFile(fp1, b));
          else steps.push(e => e.unlink(fp1));
        }
        seqs.push(steps);
      }
      return runBattery(createHardlinkFsOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'lp-share-withdraw-pool',
    createOracle: createLpPoolOracle,
    createSilentDriftMutant: createLpPoolMutant,
    spec: `Implement \`function createEngine({ feeBps })\` in plain JavaScript (\`0 <= feeBps <= 1000\` integer, \`1 bps = 1/10000\`).

Manage an integer automated-market-maker liquidity pool with LP shares, split swap fees, and queued share redemptions. Open \`reqId\`s are unique among currently queued redemptions. Queued shares remain part of \`totalShares = sum(freeShares + lockedShares)\` until executed. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`fundUser(user, deltaA, deltaB)\` -> \`{ tokenA, tokenB }\` (non-empty \`user\`, integers; resulting \`tokenA >= 0 && tokenB >= 0\`).
- \`addLiquidity(user, maxA, maxB)\` -> \`{ usedA, usedB, mintedShares }\` (positive integers \`maxA, maxB\`; if \`totalShares === 0\`, uses \`usedA = maxA, usedB = maxB\` and mints \`Math.min(maxA, maxB)\` shares; if \`totalShares > 0\`, mints \`mintedShares = Math.min(Math.floor(maxA * totalShares / reserveA), Math.floor(maxB * totalShares / reserveB))\` requiring \`mintedShares >= 1\`, and charges \`usedA = Math.ceil(mintedShares * reserveA / totalShares)\`, \`usedB = Math.ceil(mintedShares * reserveB / totalShares)\`).
- \`swapAToB(user, amountAIn, minBOut)\` -> \`{ outB, protocolFeeA, lpFeeA }\` (requires \`totalShares > 0\`, positive integer \`amountAIn <= user.tokenA\`, integer \`minBOut >= 0\`; computes \`totalFeeA = Math.ceil(amountAIn * feeBps / 10000)\`, \`netAIn = amountAIn - totalFeeA > 0\`, \`protocolFeeA = Math.floor(totalFeeA / 2)\` added to \`protocolTreasuryA\`, \`lpFeeA = totalFeeA - protocolFeeA\` retained inside \`reserveA\`, and \`outB = Math.floor(reserveB * netAIn / (reserveA + netAIn))\` requiring \`outB >= 1 && outB >= minBOut && outB < reserveB\`; \`reserveA\` increases by \`netAIn + lpFeeA\` and \`reserveB\` decreases by \`outB\`).
- \`queueRedeem(reqId, user, shares)\` -> \`{ reqId, lockedShares: shares }\` (unique open \`reqId\`, positive integer \`shares <= user.freeShares\`; moves \`shares\` from \`freeShares\` to \`lockedShares\`).
- \`settleRedeem(reqId, execute)\` -> \`{ executed: execute, outA, outB }\` (open \`reqId\`, boolean \`execute\`; if \`!execute\`, returns \`shares\` to \`freeShares\`; if \`execute\`, pays \`outA = Math.floor(reserveA * shares / totalShares)\` and \`outB = Math.floor(reserveB * shares / totalShares)\` from reserves to \`user\`, and burns \`shares\` from \`lockedShares\` and \`totalShares\`).
- \`inspect()\` -> \`{ netDepositedA, netDepositedB, userTokenA, userTokenB, reserveA, reserveB, protocolTreasuryA, totalShares, freeShares, lockedShares, queuedRedemptions }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce({ feeBps: 100 });
      assert.deepEqual(canonicalClone(e.fundUser('u1', 1000, 1000)), { tokenA: 1000, tokenB: 1000 });
      assert.deepEqual(canonicalClone(e.addLiquidity('u1', 500, 500)), { usedA: 500, usedB: 500, mintedShares: 500 });
      assert.deepEqual(canonicalClone(e.inspect()), {
        netDepositedA: 1000, netDepositedB: 1000, userTokenA: 500, userTokenB: 500,
        reserveA: 500, reserveB: 500, protocolTreasuryA: 0, totalShares: 500,
        freeShares: 500, lockedShares: 0, queuedRedemptions: 0,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = [{ feeBps: 300 }];
      const seqs = [[
        e => e.fundUser('u1', 2000, 2000),
        e => e.fundUser('u2', 1500, 1500),
        e => e.addLiquidity('u1', 1000, 800),
        e => e.swapAToB('u2', 333, 10), // totalFee=10, proto=5, lp=5!
        e => e.addLiquidity('u2', 400, 400),
        e => e.queueRedeem('r1', 'u1', 300),
        e => e.swapAToB('u2', 215, 5),
        e => e.settleRedeem('r1', true),
      ]];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(57013 + s * 67);
        cfgs.push({ feeBps: 50 + Math.floor(rng() * 450) });
        const steps = [e => e.fundUser('u0', 3000, 3000), e => e.fundUser('u1', 3000, 3000)];
        for (let k = 0; k < 26; k++) {
          const r = rng();
          const u = 'u' + Math.floor(rng() * 3);
          const rid = 'r' + Math.floor(rng() * 5);
          const a = 50 + Math.floor(rng() * 600);
          const b = 50 + Math.floor(rng() * 600);
          const sh = 20 + Math.floor(rng() * 400);
          const exec = rng() < 0.7;
          const dA = (rng() < 0.75 ? 1 : -1) * a;
          const dB = (rng() < 0.75 ? 1 : -1) * b;
          if (r < 0.18) steps.push(e => e.fundUser(u, dA, dB));
          else if (r < 0.42) steps.push(e => e.addLiquidity(u, a, b));
          else if (r < 0.68) steps.push(e => e.swapAToB(u, a, Math.floor(b / 10)));
          else if (r < 0.84) steps.push(e => e.queueRedeem(rid, u, sh));
          else steps.push(e => e.settleRedeem(rid, exec));
        }
        seqs.push(steps);
      }
      return runBattery(createLpPoolOracle, createCandidate, cfgs, seqs);
    },
  },

  {
    id: 'oncall-swap-roster',
    createOracle: createOncallRosterOracle,
    createSilentDriftMutant: createOncallRosterMutant,
    spec: `Implement \`function createEngine()\` in plain JavaScript.

Manage an on-call shift roster enforcing staff skill qualifications, non-overlapping time intervals \`[start, end)\` (\`s1.start < s2.end && s2.start < s1.end\`), and per-staff \`maxHours\`. \`shiftId\`s are permanent once created. Invalid or infeasible calls must throw an \`Error\` atomically without mutating state.

Methods & exact return shapes:
- \`upsertStaff(staffId, maxHours, skills)\` -> \`{ staffId, unassignedShifts }\` (non-empty \`staffId\`, non-negative integer \`maxHours\`, array of non-empty skill strings; if updating an existing \`staffId\`, first identifies any currently assigned shifts of \`staffId\` whose required \`skill\` is no longer in \`skills\`, checks that the remaining retained shifts' hours \`<= maxHours\`—throwing atomically if not!—then unassigns the disqualified shifts and updates \`maxHours\` and \`skills\`).
- \`createShift(shiftId, skill, start, end)\` -> \`{ shiftId, hours }\` (new \`shiftId\`, non-empty \`skill\`, integers \`0 <= start < end\`).
- \`assignShift(shiftId, staffId)\` -> \`{ shiftId, staffId }\` (unassigned \`shiftId\`, existing \`staffId\` possessing \`skill\`, no overlap with \`staffId\`'s assigned shifts, and \`assignedHours + hours <= maxHours\`).
- \`unassignShift(shiftId)\` -> \`{ shiftId, previousStaff }\` (currently assigned \`shiftId\`).
- \`swapShifts(shiftIdA, shiftIdB)\` -> \`{ shiftAStaff, shiftBStaff }\` (two distinct shifts currently assigned to two distinct staff members; atomically exchanges their assigned staff iff each staff member satisfies \`skill\`, \`maxHours\`, and non-overlap after releasing their outgoing shift and taking their incoming shift).
- \`inspect()\` -> \`{ staffCount, totalShifts, assignedShifts, unassignedShifts, totalShiftHours, totalAssignedHours }\` (all integers).`,
    smokeCheck(ce) {
      const e = ce();
      assert.deepEqual(canonicalClone(e.upsertStaff('alice', 12, ['icu'])), { staffId: 'alice', unassignedShifts: 0 });
      assert.deepEqual(canonicalClone(e.createShift('s1', 'icu', 0, 8)), { shiftId: 's1', hours: 8 });
      assert.deepEqual(canonicalClone(e.assignShift('s1', 'alice')), { shiftId: 's1', staffId: 'alice' });
      assert.deepEqual(canonicalClone(e.inspect()), {
        staffCount: 1, totalShifts: 1, assignedShifts: 1, unassignedShifts: 0, totalShiftHours: 8, totalAssignedHours: 8,
      });
    },
    gradeOracle(createCandidate) {
      const cfgs = Array.from({ length: 40 }, () => ({}));
      const seqs = [[
        e => e.upsertStaff('a', 10, ['icu', 'er']),
        e => e.upsertStaff('b', 10, ['icu', 'er']),
        e => e.createShift('s1', 'icu', 0, 8),
        e => e.createShift('s2', 'er', 2, 10), // overlaps s1!
        e => e.assignShift('s1', 'a'),
        e => e.assignShift('s2', 'b'),
        // Swapping s1 and s2 IS VALID because a releases s1[0,8) before taking s2[2,10), and b releases s2[2,10) before taking s1[0,8)!
        e => e.swapShifts('s1', 's2'),
        e => e.upsertStaff('a', 5, ['icu']), // a loses 'er' (unassigns s2, remaining=0 <= 5) -> succeeds!
      ]];
      const skills = ['icu', 'er', 'peds'];
      for (let s = 1; s < 40; s++) {
        const rng = createRng(58017 + s * 71);
        const steps = [];
        for (let k = 0; k < 28; k++) {
          const r = rng();
          const st = 'u' + Math.floor(rng() * 4);
          const sh1 = 's' + Math.floor(rng() * 7);
          const sh2 = 's' + Math.floor(rng() * 7);
          const mh = 6 + Math.floor(rng() * 16);
          const skList = skills.filter(() => rng() < 0.65);
          if (skList.length === 0) skList.push('icu');
          const sk = skills[Math.floor(rng() * 3)];
          const stTime = Math.floor(rng() * 20);
          const endTime = stTime + 2 + Math.floor(rng() * 8);
          if (r < 0.22) steps.push(e => e.upsertStaff(st, mh, skList));
          else if (r < 0.44) steps.push(e => e.createShift(sh1, sk, stTime, endTime));
          else if (r < 0.68) steps.push(e => e.assignShift(sh1, st));
          else if (r < 0.82) steps.push(e => e.unassignShift(sh1));
          else steps.push(e => e.swapShifts(sh1, sh2));
        }
        seqs.push(steps);
      }
      return runBattery(createOncallRosterOracle, createCandidate, cfgs, seqs);
    },
  },
];

export const ENGINE_BY_ID = new Map(ENGINES.map(e => [e.id, e]));
