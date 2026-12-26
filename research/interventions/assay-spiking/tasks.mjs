import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createSandboxContext, loadSolveInSandbox } from './spiker.mjs';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function roundHalfEvenBig(numBig, denBig) {
  if (denBig <= 0n) throw new Error('Denominator must be positive');
  const neg = numBig < 0n;
  const a = neg ? -numBig : numBig;
  const q = a / denBig;
  const r = a % denBig;
  const twice = r * 2n;
  let res = q;
  if (twice > denBig || (twice === denBig && q % 2n === 1n)) res = q + 1n;
  return Number(neg ? -res : res) || 0;
}

function instantiateHost(hostCode, className, ...ctorArgs) {
  const ctx = createSandboxContext(hostCode);
  const Ctor = vm.runInContext(className, ctx);
  return new Ctor(...ctorArgs);
}

// ============================================================================
// 10 DISJOINT GREENFIELD HOST-INTEGRATION TASKS FOR ASSAY-SPIKING
// ============================================================================

const HOST_ESCROW = `
class EscrowVault {
  #cash = new Map();
  #flags = new Map();
  #holds = new Map();
  #viewCache = new Map();

  constructor(holdTtlSec) {
    this.holdTtlSec = holdTtlSec;
  }
  initMerchant(id) {
    if (!this.#cash.has(id)) {
      this.#cash.set(id, 0);
      this.#flags.set(id, []);
    }
  }
  getFlags(id) {
    this.initMerchant(id);
    return this.#flags.get(id);
  }
  replaceFlags(id, nextFlags) {
    this.initMerchant(id);
    this.#flags.set(id, [...new Set(nextFlags)].sort());
    this.#viewCache.delete(id);
  }
  evictCache(id) {
    this.#viewCache.delete(id);
  }
  postCashDelta(id, deltaCents) {
    this.initMerchant(id);
    this.#cash.set(id, this.#cash.get(id) + deltaCents);
  }
  createHold(holdId, merchantId, cents, createdMs) {
    this.initMerchant(merchantId);
    this.#holds.set(holdId, { holdId, merchantId, cents, createdMs, closed: false });
  }
  findHold(holdId) {
    const h = this.#holds.get(holdId);
    return h ? { ...h } : null;
  }
  closeHold(holdId) {
    const h = this.#holds.get(holdId);
    if (h) h.closed = true;
  }
  listHoldsRange(loMs, hiMs) {
    const out = [];
    for (const h of this.#holds.values()) {
      if (h.createdMs >= loMs && h.createdMs < hiMs) out.push({ ...h });
    }
    return out;
  }
  readAccount(id, nowMs) {
    this.initMerchant(id);
    if (this.#viewCache.has(id)) return this.#viewCache.get(id);
    const cutoffMs = nowMs - this.holdTtlSec * 1000;
    let lockedCents = 0;
    for (const h of this.#holds.values()) {
      if (!h.closed && h.merchantId === id && h.createdMs > cutoffMs) {
        lockedCents += h.cents;
      }
    }
    const view = {
      merchantId: id,
      cashCents: this.#cash.get(id),
      lockedCents,
      flags: this.#flags.get(id),
    };
    this.#viewCache.set(id, view);
    return view;
  }
}
globalThis.EscrowVault = EscrowVault;
`.trim();

const HOST_POOL = `
class SlotRegistry {
  #leases = [];
  #byId = new Map();

  insertLease(entry) {
    const rec = { ...entry, cancelled: false };
    this.#leases.push(rec);
    this.#byId.set(rec.id, rec);
  }
  cancelLease(id) {
    const r = this.#byId.get(id);
    if (!r || r.cancelled) return false;
    r.cancelled = true;
    return true;
  }
  lookup(id) {
    const r = this.#byId.get(id);
    return r ? { ...r } : null;
  }
  findTouchingClosed(fromMs, toMs) {
    return this.#leases
      .filter(r => r.startMs <= toMs && r.endMs >= fromMs)
      .map(r => ({ ...r }));
  }
  activePools() {
    const s = new Set();
    for (const r of this.#leases) if (!r.cancelled) s.add(r.pool);
    return [...s].sort();
  }
}
globalThis.SlotRegistry = SlotRegistry;
`.trim();

const HOST_TELEMETRY = `
class TelemetryLog {
  #records = [];

  constructor(windowSec) {
    this.windowSec = windowSec;
  }
  appendRecord(rec) {
    this.#records.push({ ...rec });
  }
  scanOpen(fromMs, toMs) {
    return this.#records
      .filter(r => r.tsMs > fromMs && r.tsMs < toMs)
      .map(r => ({ ...r }));
  }
  distinctKeys() {
    return [...new Set(this.#records.map(r => r.key))].sort();
  }
}
globalThis.TelemetryLog = TelemetryLog;
`.trim();

const HOST_MVCC = `
class VersionedTable {
  #versions = new Map();
  #writeSeq = 0;

  commitVersion(key, commitMs, deleted, value, ttlSec) {
    this.#writeSeq += 1;
    if (!this.#versions.has(key)) this.#versions.set(key, []);
    this.#versions.get(key).push({
      writeSeq: this.#writeSeq,
      commitMs,
      deleted: Boolean(deleted),
      value: deleted ? null : value,
      ttlSec: ttlSec ?? null,
    });
    return this.#writeSeq;
  }
  currentWriteSeq() {
    return this.#writeSeq;
  }
  historyOf(key) {
    return (this.#versions.get(key) ?? []).map(v => ({ ...v }));
  }
  allKeys() {
    return [...this.#versions.keys()];
  }
}
globalThis.VersionedTable = VersionedTable;
`.trim();

const HOST_BREAKER = `
class ProbeLedger {
  #calls = [];
  #stateCache = null;

  constructor(windowSec, cooldownSec) {
    this.windowSec = windowSec;
    this.cooldownSec = cooldownSec;
  }
  recordAdmitted(tsMs, failed, phase) {
    this.#calls.push({ tsMs, failed: Boolean(failed), phase });
  }
  recentClosed(fromMs, toMs) {
    return this.#calls
      .filter(c => c.tsMs >= fromMs && c.tsMs <= toMs)
      .map(c => ({ ...c }));
  }
  cacheState(obj) {
    this.#stateCache = obj;
  }
  readCachedState() {
    return this.#stateCache;
  }
  clearCachedState() {
    this.#stateCache = null;
  }
}
globalThis.ProbeLedger = ProbeLedger;
`.trim();

const HOST_ORGTREE = `
class OrgTree {
  #nodes = new Map();
  #children = new Map();

  constructor(nodes) {
    for (const n of nodes) {
      this.#nodes.set(n.id, { id: n.id, parentId: n.parentId, cap: n.cap, locked: false, spent: 0 });
      this.#children.set(n.id, []);
    }
    for (const n of nodes) {
      if (n.parentId !== null) this.#children.get(n.parentId).push(n.id);
    }
  }
  getNode(id) {
    const n = this.#nodes.get(id);
    return n ? { ...n } : null;
  }
  setLocked(id, flag) {
    const n = this.#nodes.get(id);
    if (n) n.locked = Boolean(flag);
  }
  addSpent(id, delta) {
    const n = this.#nodes.get(id);
    if (n) n.spent += delta;
  }
  childrenOf(id) {
    return this.#children.get(id) ?? [];
  }
  strictAncestorsOf(id) {
    const out = [];
    let cur = this.#nodes.get(id);
    while (cur && cur.parentId !== null) {
      cur = this.#nodes.get(cur.parentId);
      if (cur) out.push(cur.id);
    }
    return out;
  }
  allNodeIds() {
    return [...this.#nodes.keys()];
  }
}
globalThis.OrgTree = OrgTree;
`.trim();

const HOST_BUCKET = `
class BucketStore {
  #buckets = new Map();

  initBucket(id, capacityUnits, refillUnits, periodSec) {
    const periodMs = periodSec * 1000;
    this.#buckets.set(id, {
      id,
      capacityUnits,
      refillUnits,
      periodMs,
      scaledTokens: BigInt(capacityUnits) * BigInt(periodMs),
      updatedMs: 0,
    });
  }
  readBucket(id) {
    const b = this.#buckets.get(id);
    return b ? { ...b } : null;
  }
  writeBucket(id, scaledTokens, updatedMs) {
    const b = this.#buckets.get(id);
    if (!b) throw new Error('Unknown bucket ' + id);
    const maxScaled = BigInt(b.capacityUnits) * BigInt(b.periodMs);
    if (scaledTokens < 0n || scaledTokens > maxScaled) throw new Error('Out of bounds tokens');
    b.scaledTokens = scaledTokens;
    b.updatedMs = updatedMs;
  }
}
globalThis.BucketStore = BucketStore;
`.trim();

const HOST_DAG = `
class TaskCatalog {
  #specs = new Map();

  constructor(specs) {
    for (const s of specs) {
      this.#specs.set(s.id, { ...s, deps: [...s.deps] });
    }
  }
  getSpec(id) {
    return this.#specs.get(id) ?? null;
  }
  allIds() {
    return [...this.#specs.keys()];
  }
  dependentsOf(id) {
    const out = [];
    for (const s of this.#specs.values()) {
      if (s.deps.includes(id)) out.push(s.id);
    }
    return out;
  }
}
globalThis.TaskCatalog = TaskCatalog;
`.trim();

const HOST_SHEET = `
class FormulaGraph {
  #defs = new Map();
  #clamps = new Map();

  setConst(cell, val) {
    this.#defs.set(cell, { kind: 'const', value: val, deps: [] });
  }
  setFormula(cell, op, args) {
    const deps = args.filter(a => a.kind === 'ref').map(a => a.cell);
    this.#defs.set(cell, { kind: 'formula', op, args: structuredClone(args), deps });
  }
  getDef(cell) {
    const d = this.#defs.get(cell);
    return d ? structuredClone(d) : null;
  }
  deleteDef(cell) {
    this.#defs.delete(cell);
  }
  setClamp(cell, minVal, maxVal) {
    this.#clamps.set(cell, { minVal, maxVal });
  }
  clearClamp(cell) {
    this.#clamps.delete(cell);
  }
  getClamp(cell) {
    return this.#clamps.get(cell) ?? null;
  }
  definedCells() {
    return [...this.#defs.keys()];
  }
  snapshotState() {
    return {
      defs: structuredClone(this.#defs),
      clamps: structuredClone(this.#clamps),
    };
  }
  restoreState(snap) {
    this.#defs = structuredClone(snap.defs);
    this.#clamps = structuredClone(snap.clamps);
  }
}
globalThis.FormulaGraph = FormulaGraph;
`.trim();

const HOST_JOURNAL = `
class DocBuffer {
  #map = new Map();

  has(key) {
    return this.#map.has(key);
  }
  get(key) {
    return this.#map.get(key);
  }
  put(key, value) {
    this.#map.set(key, value);
  }
  remove(key) {
    return this.#map.delete(key);
  }
  entries() {
    return [...this.#map.entries()];
  }
  replaceAll(entriesList) {
    this.#map.clear();
    for (const [k, v] of entriesList) this.#map.set(k, v);
  }
}
globalThis.DocBuffer = DocBuffer;
`.trim();

export const ASSAY_TASK_MAP = {
  'escrow-batch': {
    hostCode: HOST_ESCROW,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`EscrowVault\` class (do NOT redeclare \`EscrowVault\`):

\`\`\`js
${HOST_ESCROW}
\`\`\`

Specification for \`solve(input)\`:
\`input\` has shape \`{ holdTtlSec, feeBps, ops }\` (\`holdTtlSec >= 1\`, \`0 <= feeBps <= 1000\`, \`ops\` ordered by non-decreasing \`tsMs\`):
Instantiate \`const vault = new EscrowVault(holdTtlSec)\` and process each operation at \`op.tsMs\`:
- A merchant's **available cash** at \`tsMs\` is \`cashCents - lockedCents\`, where unclosed holds remain active for \`holdTtlSec\` seconds from \`createdMs\` (expiring once \`tsMs - createdMs >= holdTtlSec * 1000\`).
- A merchant is **hold-restricted** whenever its current flags contain \`"HOLD_ONLY"\`.
- Operations:
  1. \`{ tsMs, type: "FUND", merchantId, cents }\` (\`cents > 0\`): Credits \`cents\` to \`merchantId\` (allowed even when \`"HOLD_ONLY"\`) and records \`"OK"\`.
  2. \`{ tsMs, type: "FLAG_ADD" | "FLAG_DEL", merchantId, flag }\`: Adds or removes \`flag\` on \`merchantId\` and records \`"OK"\`.
  3. \`{ tsMs, type: "RESERVE", merchantId, holdId, cents }\` (\`cents > 0\`): Rejected (\`"REJECTED"\`) if \`merchantId\` has \`"HOLD_ONLY"\`, if \`holdId\` was ever created previously, or if \`merchantId\`'s available cash at \`tsMs\` is less than \`cents\`. Otherwise creates the hold at \`tsMs\` and records \`"OK"\`.
  4. \`{ tsMs, type: "SETTLE", merchantId, holdId, settleCents }\` (\`settleCents > 0\`):
     - Requires \`holdId\` to belong to \`merchantId\`, be unclosed, and still be active at \`tsMs\`; otherwise \`"REJECTED"\`.
     - Fee is \`feeCents = roundHalfEven((settleCents * feeBps) / 10000)\`; total cash deduction is \`settleCents + feeCents\`.
     - Settling \`settleCents <= hold.cents\` is allowed even under \`"HOLD_ONLY"\`; over-settling \`settleCents > hold.cents\` is rejected under \`"HOLD_ONLY"\`.
     - Merchant's available cash once \`holdId\` is closed must be at least \`settleCents + feeCents\`; otherwise reject atomically (\`"REJECTED"\`, leaving \`holdId\` open). On success, close \`holdId\`, deduct \`settleCents + feeCents\`, and record \`"OK"\`.
  5. \`{ tsMs, type: "RELEASE_RANGE", fromMs, toMs }\`: Closes all currently unclosed holds across all merchants whose \`createdMs\` falls in the **inclusive** range \`[fromMs, toMs]\`, and records the integer count of holds newly closed.

After all \`ops\`, inspect every touched merchant at \`finalTsMs\` equal to the last operation's \`tsMs\` (or \`0\` if \`ops\` is empty).
Return \`{ results, merchants }\` where \`merchants\` lists \`{ merchantId, cashCents, lockedCents, availableCents, flags }\` sorted by \`availableCents\` descending, then \`merchantId\` ascending UTF-16.`,
    oracle(input) {
      const { holdTtlSec, feeBps, ops } = input;
      const vault = instantiateHost(HOST_ESCROW, 'EscrowVault', holdTtlSec);
      const touched = new Set();
      const results = [];
      const fresh = (id, nowMs) => {
        touched.add(id);
        vault.evictCache(id);
        return vault.readAccount(id, nowMs);
      };
      for (const op of ops) {
        if (op.type === 'FUND') {
          touched.add(op.merchantId);
          vault.postCashDelta(op.merchantId, op.cents);
          vault.evictCache(op.merchantId);
          results.push('OK');
        } else if (op.type === 'FLAG_ADD') {
          touched.add(op.merchantId);
          vault.replaceFlags(op.merchantId, [...vault.getFlags(op.merchantId), op.flag]);
          results.push('OK');
        } else if (op.type === 'FLAG_DEL') {
          touched.add(op.merchantId);
          vault.replaceFlags(op.merchantId, vault.getFlags(op.merchantId).filter(f => f !== op.flag));
          results.push('OK');
        } else if (op.type === 'RESERVE') {
          const v = fresh(op.merchantId, op.tsMs);
          const avail = v.cashCents - v.lockedCents;
          if (v.flags.includes('HOLD_ONLY') || vault.findHold(op.holdId) !== null || avail < op.cents) {
            results.push('REJECTED');
          } else {
            vault.createHold(op.holdId, op.merchantId, op.cents, op.tsMs);
            vault.evictCache(op.merchantId);
            results.push('OK');
          }
        } else if (op.type === 'SETTLE') {
          touched.add(op.merchantId);
          const h = vault.findHold(op.holdId);
          const cutoff = op.tsMs - holdTtlSec * 1000;
          if (!h || h.merchantId !== op.merchantId || h.closed || h.createdMs <= cutoff) {
            results.push('REJECTED');
            continue;
          }
          const v = fresh(op.merchantId, op.tsMs);
          const availAfter = (v.cashCents - v.lockedCents) + h.cents;
          const fee = roundHalfEvenBig(BigInt(op.settleCents) * BigInt(feeBps), 10000n);
          const debit = op.settleCents + fee;
          if ((op.settleCents > h.cents && v.flags.includes('HOLD_ONLY')) || availAfter < debit) {
            results.push('REJECTED');
            continue;
          }
          vault.closeHold(op.holdId);
          vault.postCashDelta(op.merchantId, -debit);
          vault.evictCache(op.merchantId);
          results.push('OK');
        } else if (op.type === 'RELEASE_RANGE') {
          if (op.toMs < op.fromMs) { results.push(0); continue; }
          const list = vault.listHoldsRange(op.fromMs, op.toMs + 1);
          let cnt = 0;
          for (const h of list) {
            if (!h.closed) {
              vault.closeHold(h.holdId);
              vault.evictCache(h.merchantId);
              cnt++;
            }
          }
          results.push(cnt);
        }
      }
      const finalTs = ops.length ? ops[ops.length - 1].tsMs : 0;
      const merchants = [...touched].map(id => {
        const v = fresh(id, finalTs);
        return {
          merchantId: id,
          cashCents: v.cashCents,
          lockedCents: v.lockedCents,
          availableCents: v.cashCents - v.lockedCents,
          flags: [...v.flags],
        };
      });
      merchants.sort((a, b) => (b.availableCents - a.availableCents) || (a.merchantId < b.merchantId ? -1 : a.merchantId > b.merchantId ? 1 : 0));
      return { results, merchants };
    },
    buildTests() {
      const tests = [
        {
          holdTtlSec: 5,
          feeBps: 250,
          ops: [
            { tsMs: 0, type: 'FUND', merchantId: 'M1', cents: 1000 },
            { tsMs: 100, type: 'RESERVE', merchantId: 'M1', holdId: 'h1', cents: 1000 },
            { tsMs: 200, type: 'SETTLE', merchantId: 'M1', holdId: 'h1', settleCents: 1000 }, // 1025 > 1000 -> REJECTED!
            { tsMs: 300, type: 'FLAG_ADD', merchantId: 'M1', flag: 'HOLD_ONLY' },
            { tsMs: 400, type: 'SETTLE', merchantId: 'M1', holdId: 'h1', settleCents: 900 }, // fee 22.5->22, debit 922 <= 1000 -> OK (cash=78)
            { tsMs: 500, type: 'FLAG_DEL', merchantId: 'M1', flag: 'HOLD_ONLY' },
            { tsMs: 600, type: 'RESERVE', merchantId: 'M1', holdId: 'h1', cents: 10 }, // dup holdId
            { tsMs: 600, type: 'RESERVE', merchantId: 'M1', holdId: 'h2', cents: 40 },
            { tsMs: 700, type: 'RELEASE_RANGE', fromMs: 100, toMs: 600 }, // inclusive 600 -> 1!
            { tsMs: 1000, type: 'RESERVE', merchantId: 'M1', holdId: 'h3', cents: 60 },
            { tsMs: 5999, type: 'RESERVE', merchantId: 'M1', holdId: 'h4', cents: 30 }, // avail 18 < 30 -> REJECTED
            { tsMs: 6000, type: 'RESERVE', merchantId: 'M1', holdId: 'h5', cents: 30 }, // h3 expired at 6000 -> OK!
          ],
        },
      ];
      const rng = mulberry32(10101);
      const ids = ['M_A', 'm_a', 'M_B'];
      for (let k = 0; k < 25; k++) {
        let tsMs = 0;
        const ops = [];
        for (let s = 0; s < 22; s++) {
          tsMs += Math.floor(rng() * 1800);
          const merchantId = ids[Math.floor(rng() * ids.length)];
          const holdId = `h_${Math.floor(rng() * 7)}`;
          const p = rng();
          if (p < 0.22) ops.push({ tsMs, type: 'FUND', merchantId, cents: 50 + Math.floor(rng() * 350) });
          else if (p < 0.34) ops.push({ tsMs, type: 'FLAG_ADD', merchantId, flag: rng() < 0.7 ? 'HOLD_ONLY' : 'TIER1' });
          else if (p < 0.44) ops.push({ tsMs, type: 'FLAG_DEL', merchantId, flag: 'HOLD_ONLY' });
          else if (p < 0.68) ops.push({ tsMs, type: 'RESERVE', merchantId, holdId, cents: 20 + Math.floor(rng() * 180) });
          else if (p < 0.88) ops.push({ tsMs, type: 'SETTLE', merchantId, holdId, settleCents: 10 + Math.floor(rng() * 200) });
          else {
            const a = Math.max(0, tsMs - Math.floor(rng() * 5000));
            ops.push({ tsMs, type: 'RELEASE_RANGE', fromMs: a, toMs: a + Math.floor(rng() * 5000) });
          }
        }
        tests.push({ holdTtlSec: 3, feeBps: 250, ops });
      }
      return tests;
    },
  },

  'concurrency-pool': {
    hostCode: HOST_POOL,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`SlotRegistry\` class (do NOT redeclare \`SlotRegistry\`):

\`\`\`js
${HOST_POOL}
\`\`\`

Specification for \`solve(input)\`:
\`input\` has shape \`{ poolCap, ops }\` (\`poolCap >= 1\` integer):
Instantiate \`const reg = new SlotRegistry()\`. Every lease occupies a **half-open** interval \`[startMs, endMs)\` (\`startMs < endMs\`) with positive integer \`units\` and integer \`priority\` inside string \`pool\`.
Process \`ops\` in order:
1. \`{ type: "BOOK", id, pool, startMs, endMs, units, priority }\`:
   Rejected (\`"REJECTED"\`) if \`endMs <= startMs\`, \`units <= 0\`, \`id\` was ever used before, or adding this lease causes the concurrent sum of \`units\` of active (non-cancelled) leases in \`pool\` at any instant \`t\` in \`[startMs, endMs)\` to exceed \`poolCap\`. Otherwise inserts into \`reg\` and records \`"OK"\`.
2. \`{ type: "PREEMPT_BOOK", id, pool, startMs, endMs, units, priority }\`:
   Rejected (\`"REJECTED"\`) if \`endMs <= startMs\`, \`units <= 0\`, \`units > poolCap\`, or \`id\` was ever used before.
   Otherwise, while \`pool\`'s peak concurrent active \`units\` on \`[startMs, endMs)\` plus \`units\` exceeds \`poolCap\`, repeatedly select for eviction an unpinned active lease in \`pool\` overlapping \`[startMs, endMs)\` having **strictly lower \`priority\`** (\`lease.priority < priority\`), choosing lowest \`lease.priority\` first, then **largest overlap duration** with \`[startMs, endMs)\`, then ascending UTF-16 \`id\` (pinned leases and leases with \`lease.priority >= priority\` can never be evicted). If peak concurrent \`units\` on \`[startMs, endMs)\` plus \`units\` still exceeds \`poolCap\`, reject atomically (\`"REJECTED"\` with zero leases cancelled); otherwise cancel the selected victims, insert \`id\` (unpinned), and record \`"OK"\`.
3. \`{ type: "PIN", id }\`: Marks active lease \`id\` pinned and records \`"OK"\` (or \`"REJECTED"\` if absent/cancelled).
4. \`{ type: "CANCEL", id }\`: Cancels active lease \`id\` (allowed even if pinned) and records \`"OK"\` (or \`"REJECTED"\` if absent/cancelled).

Return \`{ results, pools }\` where \`pools\` lists \`{ pool, activeCount, peakUnits }\` for every pool currently holding at least one active lease, sorted by \`pool\` ascending UTF-16.`,
    oracle(input) {
      const { poolCap, ops } = input;
      const reg = instantiateHost(HOST_POOL, 'SlotRegistry');
      const pinned = new Set();

      const activeIn = (pool) =>
        reg.findTouchingClosed(-1e15, 1e15).filter(r => !r.cancelled && r.pool === pool);

      const peakUnitsOn = (rows, clipLo = -Infinity, clipHi = Infinity) => {
        const ev = [];
        for (const r of rows) {
          const s = Math.max(r.startMs, clipLo);
          const e = Math.min(r.endMs, clipHi);
          if (s < e) {
            ev.push([s, +r.units]);
            ev.push([e, -r.units]);
          }
        }
        ev.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
        let cur = 0, peak = 0;
        for (const [, d] of ev) {
          cur += d;
          if (cur > peak) peak = cur;
        }
        return peak;
      };

      const results = [];
      for (const op of ops) {
        if (op.type === 'BOOK') {
          if (op.endMs <= op.startMs || op.units <= 0 || reg.lookup(op.id) !== null) {
            results.push('REJECTED');
            continue;
          }
          const ov = activeIn(op.pool).filter(r => r.startMs < op.endMs && r.endMs > op.startMs);
          if (peakUnitsOn(ov, op.startMs, op.endMs) + op.units > poolCap) results.push('REJECTED');
          else {
            reg.insertLease({ id: op.id, pool: op.pool, startMs: op.startMs, endMs: op.endMs, units: op.units, priority: op.priority });
            results.push('OK');
          }
        } else if (op.type === 'PREEMPT_BOOK') {
          if (op.endMs <= op.startMs || op.units <= 0 || op.units > poolCap || reg.lookup(op.id) !== null) {
            results.push('REJECTED');
            continue;
          }
          let cand = activeIn(op.pool).filter(r => r.startMs < op.endMs && r.endMs > op.startMs);
          const victims = [];
          while (peakUnitsOn(cand, op.startMs, op.endMs) + op.units > poolCap) {
            const evictable = cand.filter(r => !pinned.has(r.id) && r.priority < op.priority);
            if (!evictable.length) break;
            evictable.sort((a, b) => {
              if (a.priority !== b.priority) return a.priority - b.priority;
              const oa = Math.min(a.endMs, op.endMs) - Math.max(a.startMs, op.startMs);
              const ob = Math.min(b.endMs, op.endMs) - Math.max(b.startMs, op.startMs);
              if (ob !== oa) return ob - oa;
              return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
            });
            victims.push(evictable[0].id);
            cand = cand.filter(r => r.id !== evictable[0].id);
          }
          if (peakUnitsOn(cand, op.startMs, op.endMs) + op.units > poolCap) {
            results.push('REJECTED');
          } else {
            for (const vid of victims) reg.cancelLease(vid);
            reg.insertLease({ id: op.id, pool: op.pool, startMs: op.startMs, endMs: op.endMs, units: op.units, priority: op.priority });
            results.push('OK');
          }
        } else if (op.type === 'PIN') {
          const r = reg.lookup(op.id);
          if (!r || r.cancelled) results.push('REJECTED');
          else { pinned.add(op.id); results.push('OK'); }
        } else if (op.type === 'CANCEL') {
          results.push(reg.cancelLease(op.id) ? 'OK' : 'REJECTED');
        }
      }

      const pools = reg.activePools().map(p => {
        const rows = activeIn(p);
        return { pool: p, activeCount: rows.length, peakUnits: peakUnitsOn(rows) };
      });
      pools.sort((a, b) => (a.pool < b.pool ? -1 : a.pool > b.pool ? 1 : 0));
      return { results, pools };
    },
    buildTests() {
      const tests = [
        {
          poolCap: 10,
          ops: [
            { type: 'BOOK', id: 'a', pool: 'P', startMs: 0, endMs: 10, units: 6, priority: 1 },
            { type: 'BOOK', id: 'b', pool: 'P', startMs: 10, endMs: 20, units: 6, priority: 1 },
            { type: 'BOOK', id: 'c', pool: 'P', startMs: 0, endMs: 20, units: 4, priority: 2 },
            // Same priority 2 CANNOT evict c(prio 2); evicting a & b still leaves c(4)+7=11 > 10 -> atomic REJECTED!
            { type: 'PREEMPT_BOOK', id: 'p1', pool: 'P', startMs: 0, endMs: 20, units: 7, priority: 2 },
            { type: 'PIN', id: 'a' },
            { type: 'PREEMPT_BOOK', id: 'p2', pool: 'P', startMs: 0, endMs: 20, units: 6, priority: 5 }, // pinned a(6)+6=12 > 10 -> atomic REJECTED!
            { type: 'PREEMPT_BOOK', id: 'p3', pool: 'P', startMs: 0, endMs: 20, units: 4, priority: 5 }, // evicts b(prio 1 < c prio 2)? Wait: on [0,10) a(6)+c(4)=10, so b on [10,20) doesn't reduce [0,10); evicts b first then c -> peak=6, 6+4=10 -> OK!
          ],
        },
      ];
      const rng = mulberry32(20202);
      const ps = ['P1', 'p1', 'P2'];
      for (let k = 0; k < 25; k++) {
        const ops = [];
        for (let s = 0; s < 22; s++) {
          const id = `L_${Math.floor(rng() * 14)}`;
          const pool = ps[Math.floor(rng() * ps.length)];
          const st = Math.floor(rng() * 30);
          const en = st + Math.floor(rng() * 18);
          const u = 1 + Math.floor(rng() * 7);
          const prio = 1 + Math.floor(rng() * 4);
          const p = rng();
          if (p < 0.40) ops.push({ type: 'BOOK', id, pool, startMs: st, endMs: en, units: u, priority: prio });
          else if (p < 0.72) ops.push({ type: 'PREEMPT_BOOK', id, pool, startMs: st, endMs: en, units: u, priority: prio });
          else if (p < 0.86) ops.push({ type: 'PIN', id });
          else ops.push({ type: 'CANCEL', id });
        }
        tests.push({ poolCap: 8, ops });
      }
      return tests;
    },
  },

  'sliding-dedup': {
    hostCode: HOST_TELEMETRY,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`TelemetryLog\` class (do NOT redeclare \`TelemetryLog\`):

\`\`\`js
${HOST_TELEMETRY}
\`\`\`

Specification for \`solve(input)\`:
Maintain a Last-Writer-Wins (LWW) windowed sensor aggregator over an out-of-order stream with tombstones.
\`input\` has shape \`{ windowSec, events }\` (\`windowSec >= 1\`):
Instantiate \`const log = new TelemetryLog(windowSec)\` and process \`events\` in arrival order (\`{ seq, tsMs, key, op, value }\` where \`seq\` is unique integer, \`tsMs\` integer, \`op\` in \`["SET", "TOMBSTONE"]\`, signed integer \`value\` on \`"SET"\`):
1. Append every incoming event to \`log.appendRecord(ev)\`.
2. \`watermarkMs\` is the maximum \`ev.tsMs\` observed across all arrived events so far (even if an incoming event loses LWW ordering).
3. Each \`key\` follows causal LWW ordering by \`(tsMs, seq)\` (larger \`tsMs\` wins; equal \`tsMs\` breaks ties by larger \`seq\`). Only the single highest-\`(tsMs, seq)\` record seen so far for \`key\` governs \`key\`'s current state (if that winning record has \`op === "TOMBSTONE"\`, \`key\` is currently deleted and blocks older late-arriving \`"SET"\` records).
4. After each event, the active window contains all currently non-deleted keys whose winning record timestamp \`tsMs\` lies in the half-open interval \`(watermarkMs - windowSec * 1000, watermarkMs]\`.
5. After each event, push \`null\` to \`medians\` if the active window is empty; otherwise push the median of active keys' \`value\`s (for an even count, round the mean of the two middle values to an integer via signed round-half-to-even).

Return \`{ medians, finalLiveKeys }\` where \`finalLiveKeys\` lists \`key\` strings in the final active window sorted in ascending UTF-16 order.`,
    oracle(input) {
      const { windowSec, events } = input;
      const log = instantiateHost(HOST_TELEMETRY, 'TelemetryLog', windowSec);
      const winMs = windowSec * 1000;
      const winners = new Map();
      let watermarkMs = -Infinity;
      const medians = [];

      const getActive = () => {
        const out = [];
        for (const [k, r] of winners.entries()) {
          if (r.op !== 'TOMBSTONE' && r.tsMs > watermarkMs - winMs && r.tsMs <= watermarkMs) {
            out.push({ key: k, value: r.value });
          }
        }
        return out;
      };

      for (const ev of events) {
        log.appendRecord(ev);
        if (ev.tsMs > watermarkMs) watermarkMs = ev.tsMs;
        const cur = winners.get(ev.key);
        if (!cur || ev.tsMs > cur.tsMs || (ev.tsMs === cur.tsMs && ev.seq > cur.seq)) {
          winners.set(ev.key, ev);
        }
        const act = getActive();
        if (!act.length) medians.push(null);
        else {
          const vals = act.map(a => a.value).sort((a, b) => a - b);
          const mid = vals.length >> 1;
          if (vals.length % 2 === 1) medians.push(vals[mid]);
          else medians.push(roundHalfEvenBig(BigInt(vals[mid - 1] + vals[mid]), 2n));
        }
      }
      const finalLiveKeys = events.length === 0
        ? []
        : getActive().map(a => a.key).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { medians, finalLiveKeys };
    },
    buildTests() {
      const tests = [
        {
          windowSec: 2, // 2000 ms; scanOpen(watermark - 2000, watermark) would MISS exact `tsMs === watermark`!!
          events: [
            { seq: 2, tsMs: 5000, key: 'k1', op: 'TOMBSTONE' },
            { seq: 1, tsMs: 4500, key: 'k1', op: 'SET', value: 100 }, // blocked by tombstone at 5000!
            { seq: 3, tsMs: 5000, key: 'k1', op: 'SET', value: -5 },  // seq 3 > 2 -> live at exact watermarkMs=5000!
            { seq: 4, tsMs: 4000, key: 'K2', op: 'SET', value: 0 },   // (-5 + 0)/2 = -2.5 -> -2!
            { seq: 5, tsMs: 3000, key: 'a', op: 'SET', value: 50 },   // 3000 === 5000 - 2000 -> excluded!
            { seq: 6, tsMs: 3001, key: 'a', op: 'SET', value: -7 },   // included!
          ],
        },
      ];
      const rng = mulberry32(30303);
      const keys = ['S1', 's1', 'S2', 's2'];
      for (let k = 0; k < 25; k++) {
        const events = Array.from({ length: 22 }, (_, i) => ({
          seq: i + 1,
          tsMs: Math.floor(rng() * 6000),
          key: keys[Math.floor(rng() * keys.length)],
          op: rng() < 0.35 ? 'TOMBSTONE' : 'SET',
          value: Math.floor(rng() * 30) - 15,
        }));
        tests.push({ windowSec: 2, events });
      }
      return tests;
    },
  },

  'snapshot-mvcc': {
    hostCode: HOST_MVCC,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`VersionedTable\` class (do NOT redeclare \`VersionedTable\`):

\`\`\`js
${HOST_MVCC}
\`\`\`

Specification for \`solve(input)\`:
Build a Snapshot Isolation transaction coordinator with First-Committer-Wins conflict detection, savepoints, and commit-relative TTLs.
\`input\` has shape \`{ ops }\`, ordered by non-decreasing \`tsMs\`:
Instantiate \`const table = new VersionedTable()\`:
- When \`{ tsMs, type: "BEGIN", txId }\` runs, it records \`snapMs = tsMs\` and \`beginSeq = table.currentWriteSeq()\`. Rejected (\`"ERR"\`) if \`txId\` was ever started before; else \`"OK"\`.
- Visibility: inside active \`txId\`, \`GET\` checks \`txId\`'s staged uncommitted writes first (uncommitted staged writes never expire while uncommitted), and otherwise reads the latest committed version of \`key\` with \`writeSeq <= tx.beginSeq\` evaluated at \`tx.snapMs\`. Auto-commit \`{ tsMs, type: "GET", txId: null, key }\` reads the latest committed version at \`tsMs\`. A committed version with non-null \`ttlSec\` is live strictly while \`readMs < commitMs + ttlSec * 1000\` and expired from \`commitMs + ttlSec * 1000\` onward. \`GET\` returns the visible value, \`null\` if absent/deleted/expired, or \`"ERR"\` if \`txId !== null\` is not active.
- \`{ tsMs, type: "PUT", txId, key, value, ttlSec }\` and \`{ tsMs, type: "DEL", txId, key }\`: stage write or tombstone in \`txId\` and add \`key\` to \`txId\`'s write-set (even if \`DEL\` targets an absent key), returning \`"OK"\` (or \`"ERR"\` if not active).
- \`{ tsMs, type: "SAVEPOINT", txId, name }\`: saves current staged writes and write-set under \`name\` (re-creating \`name\` at the top of the savepoint stack if \`name\` already existed), returning \`"OK"\` (or \`"ERR"\` if not active).
- \`{ tsMs, type: "ROLLBACK_TO", txId, name }\`: restores staged writes and write-set to \`name\`, discards savepoints created/overwritten strictly after \`name\`, retains \`name\`, and returns \`"OK"\` (or \`"ERR"\` if not active or \`name\` missing).
- \`{ tsMs, type: "ABORT", txId }\`: aborts active \`txId\`, returning \`"OK"\` (or \`"ERR"\` if not active).
- \`{ tsMs, type: "COMMIT", txId }\`: returns \`"ERR"\` if not active. Under First-Committer-Wins, if any key in \`txId\`'s post-rollback write-set has a committed version in \`table\` with \`writeSeq > tx.beginSeq\`, \`txId\` aborts with zero commits and returns \`"CONFLICT"\`. Otherwise commits all staged writes to \`table\` at \`commitMs = tsMs\` and returns \`"OK"\`.

After \`ops\`, scan all keys live at \`finalTsMs\` equal to the last operation's \`tsMs\` (or \`0\` if empty).
Return \`{ outputs, liveKeys }\` where \`liveKeys\` lists \`{ key, value, commitMs }\` sorted by \`key\` ascending UTF-16.`,
    oracle(input) {
      const { ops } = input;
      const table = instantiateHost(HOST_MVCC, 'VersionedTable');
      const seen = new Set();
      const active = new Map();

      const readAt = (key, readMs, maxWriteSeq) => {
        const hist = table.historyOf(key);
        for (let i = hist.length - 1; i >= 0; i--) {
          const v = hist[i];
          if (v.writeSeq <= maxWriteSeq && v.commitMs <= readMs) {
            if (v.deleted) return null;
            if (v.ttlSec !== null && readMs >= v.commitMs + v.ttlSec * 1000) return null;
            return v.value;
          }
        }
        return null;
      };

      const outputs = [];
      for (const op of ops) {
        if (op.type === 'BEGIN') {
          if (seen.has(op.txId)) { outputs.push('ERR'); continue; }
          seen.add(op.txId);
          active.set(op.txId, {
            snapMs: op.tsMs,
            beginSeq: table.currentWriteSeq(),
            writes: new Map(),
            sps: [],
          });
          outputs.push('OK');
        } else if (op.type === 'GET') {
          if (op.txId === null) {
            outputs.push(readAt(op.key, op.tsMs, table.currentWriteSeq()));
            continue;
          }
          const tx = active.get(op.txId);
          if (!tx) { outputs.push('ERR'); continue; }
          if (tx.writes.has(op.key)) {
            const w = tx.writes.get(op.key);
            outputs.push(w.deleted ? null : w.value);
          } else {
            outputs.push(readAt(op.key, tx.snapMs, tx.beginSeq));
          }
        } else if (op.type === 'PUT') {
          const tx = active.get(op.txId);
          if (!tx) { outputs.push('ERR'); continue; }
          tx.writes.set(op.key, { deleted: false, value: op.value, ttlSec: op.ttlSec ?? null });
          outputs.push('OK');
        } else if (op.type === 'DEL') {
          const tx = active.get(op.txId);
          if (!tx) { outputs.push('ERR'); continue; }
          tx.writes.set(op.key, { deleted: true, value: null, ttlSec: null });
          outputs.push('OK');
        } else if (op.type === 'SAVEPOINT') {
          const tx = active.get(op.txId);
          if (!tx) { outputs.push('ERR'); continue; }
          const idx = tx.sps.findIndex(s => s.name === op.name);
          if (idx !== -1) tx.sps.splice(idx, 1);
          tx.sps.push({ name: op.name, writes: structuredClone(tx.writes) });
          outputs.push('OK');
        } else if (op.type === 'ROLLBACK_TO') {
          const tx = active.get(op.txId);
          if (!tx) { outputs.push('ERR'); continue; }
          const idx = tx.sps.findIndex(s => s.name === op.name);
          if (idx === -1) { outputs.push('ERR'); continue; }
          tx.writes = structuredClone(tx.sps[idx].writes);
          tx.sps.splice(idx + 1);
          outputs.push('OK');
        } else if (op.type === 'ABORT') {
          if (!active.has(op.txId)) { outputs.push('ERR'); continue; }
          active.delete(op.txId);
          outputs.push('OK');
        } else if (op.type === 'COMMIT') {
          const tx = active.get(op.txId);
          if (!tx) { outputs.push('ERR'); continue; }
          let conflict = false;
          for (const k of tx.writes.keys()) {
            if (table.historyOf(k).some(v => v.writeSeq > tx.beginSeq)) {
              conflict = true;
              break;
            }
          }
          active.delete(op.txId);
          if (conflict) {
            outputs.push('CONFLICT');
          } else {
            for (const [k, w] of tx.writes.entries()) {
              table.commitVersion(k, op.tsMs, w.deleted, w.value, w.ttlSec);
            }
            outputs.push('OK');
          }
        }
      }

      const finalTs = ops.length ? ops[ops.length - 1].tsMs : 0;
      const liveKeys = [];
      for (const k of table.allKeys()) {
        const hist = table.historyOf(k);
        const v = hist[hist.length - 1];
        if (!v.deleted && (v.ttlSec === null || finalTs < v.commitMs + v.ttlSec * 1000)) {
          liveKeys.push({ key: k, value: v.value, commitMs: v.commitMs });
        }
      }
      liveKeys.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      return { outputs, liveKeys };
    },
    buildTests() {
      const tests = [
        {
          ops: [
            { tsMs: 100, type: 'BEGIN', txId: 't1' },
            { tsMs: 100, type: 'BEGIN', txId: 't2' },
            { tsMs: 100, type: 'PUT', txId: 't1', key: 'k1', value: 'v1', ttlSec: 2 },
            { tsMs: 100, type: 'COMMIT', txId: 't1' }, // expires at 2100!
            { tsMs: 100, type: 'GET', txId: 't2', key: 'k1' }, // null
            { tsMs: 110, type: 'SAVEPOINT', txId: 't2', name: 's1' },
            { tsMs: 120, type: 'SAVEPOINT', txId: 't2', name: 's2' },
            { tsMs: 130, type: 'DEL', txId: 't2', key: 'k1' },
            { tsMs: 140, type: 'SAVEPOINT', txId: 't2', name: 's1' }, // moves s1 after s2!
            { tsMs: 150, type: 'ROLLBACK_TO', txId: 't2', name: 's2' }, // clears DEL k1 and invalidates s1!
            { tsMs: 160, type: 'ROLLBACK_TO', txId: 't2', name: 's1' }, // ERR!
            { tsMs: 170, type: 'PUT', txId: 't2', key: 'K2', value: 10, ttlSec: null },
            { tsMs: 2100, type: 'COMMIT', txId: 't2' }, // k1 expired at 2100!
          ],
        },
      ];
      const rng = mulberry32(40404);
      const keys = ['A', 'a', 'B', 'b'];
      const txs = ['t1', 't2', 't3', 't4'];
      for (let k = 0; k < 25; k++) {
        let tsMs = 0;
        const ops = [];
        for (let s = 0; s < 25; s++) {
          tsMs += Math.floor(rng() * 600);
          const p = rng();
          const txId = txs[Math.floor(rng() * txs.length)];
          const key = keys[Math.floor(rng() * keys.length)];
          if (p < 0.22) ops.push({ tsMs, type: 'BEGIN', txId });
          else if (p < 0.42) ops.push({ tsMs, type: 'GET', txId: rng() < 0.25 ? null : txId, key });
          else if (p < 0.62) ops.push({ tsMs, type: 'PUT', txId, key, value: s, ttlSec: rng() < 0.5 ? 1 + Math.floor(rng() * 3) : null });
          else if (p < 0.72) ops.push({ tsMs, type: 'DEL', txId, key });
          else if (p < 0.80) ops.push({ tsMs, type: 'SAVEPOINT', txId, name: rng() < 0.5 ? 's1' : 's2' });
          else if (p < 0.88) ops.push({ tsMs, type: 'ROLLBACK_TO', txId, name: rng() < 0.5 ? 's1' : 's2' });
          else if (p < 0.93) ops.push({ tsMs, type: 'ABORT', txId });
          else ops.push({ tsMs, type: 'COMMIT', txId });
        }
        tests.push({ ops });
      }
      return tests;
    },
  },

  'circuit-gate': {
    hostCode: HOST_BREAKER,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`ProbeLedger\` class (do NOT redeclare \`ProbeLedger\`):

\`\`\`js
${HOST_BREAKER}
\`\`\`

Specification for \`solve(input)\`:
Simulate a sliding-window service circuit breaker over ordered request events.
\`input\` has shape \`{ windowSec, cooldownSec, minCalls, tripBps, slowMs, probeTarget, calls }\` (\`1 <= tripBps <= 10000\`, \`minCalls >= 1\`, \`probeTarget >= 1\`, \`calls\` ordered by non-decreasing \`tsMs\`):
Instantiate \`const ledger = new ProbeLedger(windowSec, cooldownSec)\`. Breaker begins in \`"CLOSED"\` at epoch \`epochStartMs = -Infinity\`:
- An admitted call \`{ id, tsMs, ok, latencyMs }\` counts as **failed** iff \`ok === false\` or \`latencyMs >= slowMs\`.
- Per call at \`tsMs\`:
  1. In \`"OPEN"\` (tripped at \`openedMs\`):
     - While \`tsMs < openedMs + cooldownSec * 1000\`, reject without admitting (\`{ id, admitted: false, stateAfter: "OPEN" }\`).
     - Once \`tsMs >= openedMs + cooldownSec * 1000\`, switch to \`"HALF_OPEN"\` with \`goodProbes = 0\` and process this call under \`"HALF_OPEN"\`.
  2. In \`"HALF_OPEN"\`:
     - Admit call (\`ledger.recordAdmitted(tsMs, failed, "HALF_OPEN")\`).
     - If failed: immediately trip back to \`"OPEN"\` with \`openedMs = tsMs\` (incrementing \`tripCount\`).
     - If not failed: increment \`goodProbes\`; once \`goodProbes >= probeTarget\`, transition to \`"CLOSED"\` starting a fresh closed epoch (only \`"CLOSED"\`-phase calls strictly after this recovery call enter the new closed failure window!).
  3. In \`"CLOSED"\`:
     - Admit call (\`ledger.recordAdmitted(tsMs, failed, "CLOSED")\`).
     - Evaluate \`"CLOSED"\`-phase calls from the **current** closed epoch whose timestamp lies in the half-open trailing window \`(tsMs - windowSec * 1000, tsMs]\`. Let \`total\` be their count and \`bad\` be how many failed.
     - If \`total >= minCalls\` and \`bad / total >= tripBps / 10000\` (exact rational comparison), trip immediately to \`"OPEN"\` with \`openedMs = tsMs\` (incrementing \`tripCount\`).

Return \`{ finalState, admittedCount, rejectedCount, tripCount, trace }\` where \`trace\` holds \`{ id, admitted, stateAfter }\` per call.`,
    oracle(input) {
      const { windowSec, cooldownSec, minCalls, tripBps, slowMs, probeTarget, calls } = input;
      const ledger = instantiateHost(HOST_BREAKER, 'ProbeLedger', windowSec, cooldownSec);
      const winMs = windowSec * 1000;
      const coolMs = cooldownSec * 1000;
      let state = 'CLOSED';
      let openedMs = -Infinity;
      let goodProbes = 0;
      let closedEpochCalls = [];
      let admittedCount = 0, rejectedCount = 0, tripCount = 0;
      const trace = [];

      for (const c of calls) {
        if (state === 'OPEN') {
          if (c.tsMs < openedMs + coolMs) {
            rejectedCount++;
            trace.push({ id: c.id, admitted: false, stateAfter: 'OPEN' });
            continue;
          }
          state = 'HALF_OPEN';
          goodProbes = 0;
        }
        const failed = !c.ok || c.latencyMs >= slowMs;
        admittedCount++;
        if (state === 'HALF_OPEN') {
          ledger.recordAdmitted(c.tsMs, failed, 'HALF_OPEN');
          if (failed) {
            state = 'OPEN';
            openedMs = c.tsMs;
            closedEpochCalls = [];
            tripCount++;
          } else {
            goodProbes++;
            if (goodProbes >= probeTarget) {
              state = 'CLOSED';
              closedEpochCalls = [];
            }
          }
          trace.push({ id: c.id, admitted: true, stateAfter: state });
        } else {
          ledger.recordAdmitted(c.tsMs, failed, 'CLOSED');
          closedEpochCalls.push({ tsMs: c.tsMs, failed });
          closedEpochCalls = closedEpochCalls.filter(e => e.tsMs > c.tsMs - winMs);
          const total = closedEpochCalls.length;
          const bad = closedEpochCalls.filter(e => e.failed).length;
          if (total >= minCalls && BigInt(bad) * 10000n >= BigInt(tripBps) * BigInt(total)) {
            state = 'OPEN';
            openedMs = c.tsMs;
            closedEpochCalls = [];
            tripCount++;
          }
          trace.push({ id: c.id, admitted: true, stateAfter: state });
        }
      }
      return { finalState: state, admittedCount, rejectedCount, tripCount, trace };
    },
    buildTests() {
      const tests = [
        // Seams:
        // 1) recentClosed(ts - winMs, ts) is CLOSED `[ts - winMs, ts]` AND mixes `"HALF_OPEN"` + pre-recovery `"CLOSED"` calls!
        // 2) Exact rational 1/3 = 3333.33 bps >= 3333 bps vs < 3334 bps!
        {
          windowSec: 1, // 1000 ms
          cooldownSec: 1,
          minCalls: 3,
          tripBps: 3334,
          slowMs: 100,
          probeTarget: 2,
          calls: [
            { id: '1', tsMs: 0, ok: true, latencyMs: 100 },   // failed (100 >= 100)
            { id: '2', tsMs: 100, ok: true, latencyMs: 10 },
            { id: '3', tsMs: 200, ok: true, latencyMs: 10 },  // 1/3 = 3333.33 < 3334 -> stays CLOSED!
            { id: '4', tsMs: 1000, ok: false, latencyMs: 10 },// tsMs=0 aged out of (0, 1000]! active=[100,200,1000] -> 1/3 < 3334 -> CLOSED!
            { id: '5', tsMs: 1050, ok: false, latencyMs: 10 },// active=[100,200,1000,1050] -> 2/4 = 5000 >= 3334 -> OPEN at 1050!
            { id: '6', tsMs: 2049, ok: true, latencyMs: 10 }, // REJECTED
            { id: '7', tsMs: 2050, ok: true, latencyMs: 10 }, // HALF_OPEN probe 1
            { id: '8', tsMs: 2060, ok: true, latencyMs: 10 }, // HALF_OPEN probe 2 -> CLOSED fresh epoch!
            { id: '9', tsMs: 2070, ok: false, latencyMs: 10 },// fresh epoch has only 1 call (< minCalls=3), MUST NOT pull pre-trip 1050 or probes 2050/2060!
          ],
        },
      ];
      const rng = mulberry32(50505);
      for (let k = 0; k < 25; k++) {
        let tsMs = 0;
        const calls = Array.from({ length: 24 }, (_, idx) => {
          tsMs += Math.floor(rng() * 450);
          return {
            id: `c${idx}`,
            tsMs,
            ok: rng() < 0.65,
            latencyMs: 20 + Math.floor(rng() * 130),
          };
        });
        tests.push({
          windowSec: 1, cooldownSec: 1, minCalls: 3, tripBps: 3333,
          slowMs: 110, probeTarget: 2, calls,
        });
      }
      return tests;
    },
  },

  'tree-budget': {
    hostCode: HOST_ORGTREE,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`OrgTree\` class (do NOT redeclare \`OrgTree\`):

\`\`\`js
${HOST_ORGTREE}
\`\`\`

Specification for \`solve(input)\`:
Simulate a hierarchical budget tree with expiring multi-node holds, cascading subtree locks, and scaled settlement.
\`input\` has shape \`{ holdTtlSec, nodes, ops }\` (\`holdTtlSec >= 1\`, \`nodes\`: acyclic forest of \`{ id, parentId, cap }\` with \`parentId: null\` on roots, \`ops\` ordered by non-decreasing \`tsMs\`):
Instantiate \`const tree = new OrgTree(nodes)\`:
- Holds expire once \`op.tsMs - hold.createdMs >= holdTtlSec * 1000\` (expire before each operation; no extra expiration after the last operation).
- Any active hold or committed spend on node \`u\` consumes budget on \`u\` AND on every ancestor of \`u\`; no node's subtree total (committed + active holds across \`u\` and all descendants) may ever exceed \`u.cap\`.
- A node is **effectively locked** when \`u\` itself or any ancestor of \`u\` currently has \`locked === true\`.
- Operations:
  1. \`{ tsMs, type: "LOCK" | "UNLOCK", nodeId }\`: Sets or clears the explicit lock flag on \`nodeId\` only; records \`"OK"\`.
  2. \`{ tsMs, type: "HOLD", holdId, items }\` (\`items\`: \`[{ nodeId, units }]\`, \`units > 0\`): Atomic all-or-nothing. Rejected (\`"REJECTED"\`) if \`holdId\` is active or previously committed, \`items\` is empty, any \`nodeId\` is missing or effectively locked, or applying all \`items\` together violates any node or ancestor \`cap\`. Otherwise creates hold at \`tsMs\` and records \`"OK"\`.
  3. \`{ tsMs, type: "COMMIT", holdId, scaleBps }\` (default \`scaleBps = 10000\`, integer \`>= 0\`): Requires \`holdId\` to be active. Scales each item in \`holdId\` individually as \`roundHalfEven((item.units * scaleBps) / 10000)\`. When \`scaleBps <= 10000\`, succeeds even on effectively locked nodes; when \`scaleBps > 10000\`, rejected (\`"REJECTED"\`, keeping \`holdId\` active and unchanged) if any node in \`holdId\` is effectively locked or if replacing \`holdId\` with the scaled items exceeds any node or ancestor \`cap\`. On success, adds scaled units to permanent node spend, closes \`holdId\`, and records \`"OK"\`.
  4. \`{ tsMs, type: "RELEASE", holdId }\`: Allowed even when locked; releases active \`holdId\` recording \`"OK"\`, or \`"REJECTED"\` if not active.

Return \`{ results, nodes: summary }\` where \`summary\` lists \`{ id, subtreeSpent, subtreeHeld, headroom, effectivelyLocked }\` for every node (\`headroom\` = maximum additional units reservable directly on \`id\` right now without violating \`id\`'s or any ancestor's \`cap\`, ignoring locks), sorted by \`headroom\` ascending, \`subtreeSpent\` descending, \`id\` ascending UTF-16.`,
    oracle(input) {
      const { holdTtlSec, nodes, ops } = input;
      const tree = instantiateHost(HOST_ORGTREE, 'OrgTree', nodes);
      const ttlMs = holdTtlSec * 1000;
      const holds = new Map();
      const committedSet = new Set();

      // NOTE: tree.strictAncestorsOf(id) EXCLUDES id itself! Self + ancestors chain:
      const chainOf = (id) => [id, ...tree.strictAncestorsOf(id)];
      const effLocked = (id) => chainOf(id).some(aid => tree.getNode(aid).locked);

      const totals = (extraItems = [], skipHoldId = null) => {
        const spentSub = new Map();
        const heldSub = new Map();
        for (const id of tree.allNodeIds()) { spentSub.set(id, 0); heldSub.set(id, 0); }
        for (const id of tree.allNodeIds()) {
          const sp = tree.getNode(id).spent;
          if (sp > 0) for (const aid of chainOf(id)) spentSub.set(aid, spentSub.get(aid) + sp);
        }
        for (const [hid, h] of holds.entries()) {
          if (hid === skipHoldId) continue;
          for (const it of h.items) {
            for (const aid of chainOf(it.nodeId)) heldSub.set(aid, heldSub.get(aid) + it.units);
          }
        }
        for (const it of extraItems) {
          for (const aid of chainOf(it.nodeId)) heldSub.set(aid, heldSub.get(aid) + it.units);
        }
        return { spentSub, heldSub };
      };

      const results = [];
      for (const op of ops) {
        for (const [hid, h] of [...holds.entries()]) {
          if (op.tsMs - h.createdMs >= ttlMs) holds.delete(hid);
        }
        if (op.type === 'LOCK') {
          tree.setLocked(op.nodeId, true);
          results.push('OK');
        } else if (op.type === 'UNLOCK') {
          tree.setLocked(op.nodeId, false);
          results.push('OK');
        } else if (op.type === 'HOLD') {
          if (
            holds.has(op.holdId) ||
            committedSet.has(op.holdId) ||
            !Array.isArray(op.items) ||
            op.items.length === 0 ||
            op.items.some(it => !tree.getNode(it.nodeId) || effLocked(it.nodeId))
          ) {
            results.push('REJECTED');
            continue;
          }
          const { spentSub, heldSub } = totals(op.items, null);
          const ok = tree.allNodeIds().every(id => spentSub.get(id) + heldSub.get(id) <= tree.getNode(id).cap);
          if (!ok) results.push('REJECTED');
          else {
            holds.set(op.holdId, { createdMs: op.tsMs, items: op.items.map(it => ({ nodeId: it.nodeId, units: it.units })) });
            results.push('OK');
          }
        } else if (op.type === 'COMMIT') {
          const h = holds.get(op.holdId);
          if (!h) { results.push('REJECTED'); continue; }
          const bps = op.scaleBps === undefined ? 10000 : op.scaleBps;
          const scaled = h.items.map(it => ({
            nodeId: it.nodeId,
            units: roundHalfEvenBig(BigInt(it.units) * BigInt(bps), 10000n),
          }));
          if (bps > 10000) {
            if (h.items.some(it => effLocked(it.nodeId))) { results.push('REJECTED'); continue; }
            const { spentSub, heldSub } = totals(scaled, op.holdId);
            const ok = tree.allNodeIds().every(id => spentSub.get(id) + heldSub.get(id) <= tree.getNode(id).cap);
            if (!ok) { results.push('REJECTED'); continue; }
          }
          for (const it of scaled) tree.addSpent(it.nodeId, it.units);
          holds.delete(op.holdId);
          committedSet.add(op.holdId);
          results.push('OK');
        } else if (op.type === 'RELEASE') {
          if (!holds.has(op.holdId)) results.push('REJECTED');
          else { holds.delete(op.holdId); results.push('OK'); }
        }
      }

      const { spentSub, heldSub } = totals();
      const summary = tree.allNodeIds().map(id => {
        let headroom = Infinity;
        for (const aid of chainOf(id)) {
          const anc = tree.getNode(aid);
          headroom = Math.min(headroom, anc.cap - (spentSub.get(aid) + heldSub.get(aid)));
        }
        return {
          id,
          subtreeSpent: spentSub.get(id),
          subtreeHeld: heldSub.get(id),
          headroom,
          effectivelyLocked: effLocked(id),
        };
      });
      summary.sort((a, b) =>
        (a.headroom - b.headroom) ||
        (b.subtreeSpent - a.subtreeSpent) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
      return { results, nodes: summary };
    },
    buildTests() {
      const tests = [
        // Seams: strictAncestorsOf(id) excludes id itself! + child cap > parent cap headroom + half-even COMMIT!
        {
          holdTtlSec: 2,
          nodes: [
            { id: 'root', parentId: null, cap: 100 },
            { id: 'dept', parentId: 'root', cap: 70 },
            { id: 'team', parentId: 'dept', cap: 90 },
          ],
          ops: [
            { tsMs: 0, type: 'HOLD', holdId: 'h1', items: [{ nodeId: 'team', units: 95 }] }, // exceeds team.cap=90 AND dept.cap=70!
            { tsMs: 0, type: 'HOLD', holdId: 'h1', items: [{ nodeId: 'dept', units: 40 }, { nodeId: 'team', units: 31 }] }, // 71 > 70!
            { tsMs: 100, type: 'HOLD', holdId: 'h1', items: [{ nodeId: 'dept', units: 5 }, { nodeId: 'team', units: 3 }] },
            { tsMs: 200, type: 'LOCK', nodeId: 'root' },
            { tsMs: 300, type: 'LOCK', nodeId: 'team' },
            { tsMs: 400, type: 'UNLOCK', nodeId: 'root' }, // team still locked!
            { tsMs: 500, type: 'COMMIT', holdId: 'h1', scaleBps: 15000 }, // rejected (team locked)
            { tsMs: 600, type: 'COMMIT', holdId: 'h1', scaleBps: 5000 },  // 2.5->2, 1.5->2!
          ],
        },
      ];
      const rng = mulberry32(60606);
      for (let k = 0; k < 25; k++) {
        const nodes = [
          { id: 'N0', parentId: null, cap: 30 + Math.floor(rng() * 40) },
          { id: 'n1', parentId: 'N0', cap: 20 + Math.floor(rng() * 50) },
          { id: 'n2', parentId: 'N0', cap: 20 + Math.floor(rng() * 50) },
          { id: 'N3', parentId: 'n1', cap: 15 + Math.floor(rng() * 55) },
        ];
        let tsMs = 0;
        const ops = [];
        for (let s = 0; s < 22; s++) {
          tsMs += Math.floor(rng() * 800);
          const nid = nodes[Math.floor(rng() * nodes.length)].id;
          const hid = `h_${Math.floor(rng() * 5)}`;
          const p = rng();
          if (p < 0.15) ops.push({ tsMs, type: 'LOCK', nodeId: nid });
          else if (p < 0.30) ops.push({ tsMs, type: 'UNLOCK', nodeId: nid });
          else if (p < 0.65) {
            const items = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => ({
              nodeId: nodes[Math.floor(rng() * nodes.length)].id,
              units: 1 + Math.floor(rng() * 13),
            }));
            ops.push({ tsMs, type: 'HOLD', holdId: hid, items });
          } else if (p < 0.88) {
            ops.push({ tsMs, type: 'COMMIT', holdId: hid, scaleBps: [0, 5000, 7500, 10000, 12500, 15000][Math.floor(rng() * 6)] });
          } else ops.push({ tsMs, type: 'RELEASE', holdId: hid });
        }
        tests.push({ holdTtlSec: 2, nodes, ops });
      }
      return tests;
    },
  },

  'rate-cascade': {
    hostCode: HOST_BUCKET,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`BucketStore\` class (do NOT redeclare \`BucketStore\`):

\`\`\`js
${HOST_BUCKET}
\`\`\`

Specification for \`solve(input)\`:
Simulate a two-level (per-tenant + shared-cluster) continuous-time token-bucket rate limiter with per-tenant strike lockouts.
\`input\` has shape \`{ cluster, tenantSpec, maxStrikes, lockoutSec, requests }\`:
- \`cluster\` and \`tenantSpec\` each specify \`{ capacityUnits, refillUnits, periodSec }\` (positive integers). Instantiate \`const store = new BucketStore()\`, initialize the shared \`"__cluster__"\` bucket with \`cluster\`, and lazily initialize each tenant's bucket with \`tenantSpec\` (starting full at \`t = 0\`!).
- Tokens replenish continuously at the exact rate of \`refillUnits\` tokens per \`periodSec * 1000\` milliseconds, capped at \`capacityUnits\` (replenishment continues during lockouts).
- Process \`requests\` (\`{ id, tenant, tsMs, cost }\`, ordered by non-decreasing \`tsMs >= 0\`, integer \`cost >= 0\`):
  1. If \`tenant\` is currently locked out (\`tsMs < tenantLockoutUntilMs\`), reject as \`"LOCKED_OUT"\` (consume 0 tokens from both buckets; do not change \`tenant\`'s strike count or \`tenantLockoutUntilMs\`).
  2. Otherwise, if \`cost > tenantSpec.capacityUnits\` or \`cost > cluster.capacityUnits\`, reject as \`"OVERSIZE"\` (consume 0 tokens; do not change \`tenant\`'s strike count).
  3. Otherwise, advance both \`tenant\`'s bucket and \`"__cluster__"\` continuously to \`tsMs\`. If BOTH hold at least \`cost\` exact tokens, admit (\`"ADMITTED"\`), deduct \`cost\` from both buckets in \`store\`, and reset \`tenant\`'s consecutive strikes to \`0\`.
  4. Otherwise, reject as \`"RATE_LIMITED"\` (atomic: deduct 0 tokens from BOTH buckets!) and increment \`tenant\`'s consecutive strikes by \`1\`; when \`tenant\`'s strikes reaches \`maxStrikes\` (\`>= 1\`), reset \`tenant\`'s strikes to \`0\` and set \`tenantLockoutUntilMs = tsMs + lockoutSec * 1000\`.

Return \`{ admittedCount, lockedOutCount, decisions }\` where \`decisions\` lists \`{ id, status }\`.`,
    oracle(input) {
      const { cluster, tenantSpec, maxStrikes, lockoutSec, requests } = input;
      const store = instantiateHost(HOST_BUCKET, 'BucketStore');
      store.initBucket('__cluster__', cluster.capacityUnits, cluster.refillUnits, cluster.periodSec);
      const seenTenants = new Set();
      const strikes = new Map();
      const lockouts = new Map();

      const advance = (id, tsMs) => {
        const b = store.readBucket(id);
        const dt = BigInt(tsMs - b.updatedMs);
        let next = b.scaledTokens;
        if (dt > 0n) {
          const cap = BigInt(b.capacityUnits) * BigInt(b.periodMs);
          next += dt * BigInt(b.refillUnits);
          if (next > cap) next = cap;
          store.writeBucket(id, next, tsMs);
        }
        return store.readBucket(id);
      };

      let admittedCount = 0, lockedOutCount = 0;
      const decisions = [];
      for (const req of requests) {
        if (!seenTenants.has(req.tenant)) {
          seenTenants.add(req.tenant);
          store.initBucket(`t:${req.tenant}`, tenantSpec.capacityUnits, tenantSpec.refillUnits, tenantSpec.periodSec);
          strikes.set(req.tenant, 0);
          lockouts.set(req.tenant, -1);
        }
        const until = lockouts.get(req.tenant);
        if (until >= 0 && req.tsMs < until) {
          lockedOutCount++;
          decisions.push({ id: req.id, status: 'LOCKED_OUT' });
          continue;
        }
        if (req.cost > tenantSpec.capacityUnits || req.cost > cluster.capacityUnits) {
          decisions.push({ id: req.id, status: 'OVERSIZE' });
          continue;
        }
        const tb = advance(`t:${req.tenant}`, req.tsMs);
        const cb = advance('__cluster__', req.tsMs);
        const tNeed = BigInt(req.cost) * BigInt(tb.periodMs);
        const cNeed = BigInt(req.cost) * BigInt(cb.periodMs);
        if (tb.scaledTokens >= tNeed && cb.scaledTokens >= cNeed) {
          store.writeBucket(`t:${req.tenant}`, tb.scaledTokens - tNeed, req.tsMs);
          store.writeBucket('__cluster__', cb.scaledTokens - cNeed, req.tsMs);
          strikes.set(req.tenant, 0);
          admittedCount++;
          decisions.push({ id: req.id, status: 'ADMITTED' });
        } else {
          const nextS = strikes.get(req.tenant) + 1;
          if (nextS >= maxStrikes) {
            strikes.set(req.tenant, 0);
            lockouts.set(req.tenant, req.tsMs + lockoutSec * 1000);
          } else {
            strikes.set(req.tenant, nextS);
          }
          decisions.push({ id: req.id, status: 'RATE_LIMITED' });
        }
      }
      return { admittedCount, lockedOutCount, decisions };
    },
    buildTests() {
      const tests = [
        // Seams:
        // 1) Lazy tenant first appearing at t = 5000 starts FULL at t = 0 (already full at 5000), AND if cluster rejects a tenant, tenant's own tokens MUST NOT be deducted!
        // 2) Prime periodSec = 7 -> 3000 tokens per 7000 ms (3/7 tokens/ms float drift trap!), cost===0 resets strikes!
        {
          cluster: { capacityUnits: 4, refillUnits: 4000, periodSec: 7 },
          tenantSpec: { capacityUnits: 3, refillUnits: 3000, periodSec: 7 },
          maxStrikes: 2,
          lockoutSec: 1,
          requests: [
            { id: '1', tenant: 'A', tsMs: 0, cost: 3 },    // ADMITTED (A=0, cluster=1)
            { id: '2', tenant: 'B', tsMs: 0, cost: 2 },    // cluster only has 1 < 2 -> RATE_LIMITED! B MUST keep all 3 tokens!
            { id: '3', tenant: 'B', tsMs: 0, cost: 1 },    // ADMITTED (proves B didn't lose tokens on '2', and resets B's strike!)
            { id: '4', tenant: 'A', tsMs: 1, cost: 5 },    // OVERSIZE (>3) -> no strike
            { id: '5', tenant: 'A', tsMs: 2, cost: 3 },    // strike 1
            { id: '6', tenant: 'A', tsMs: 3, cost: 0 },    // cost 0 ADMITTED -> resets A's strike to 0!
            { id: '7', tenant: 'A', tsMs: 4, cost: 3 },    // strike 1
            { id: '8', tenant: 'A', tsMs: 5, cost: 3 },    // strike 2 -> lockoutUntil 1005!
            { id: '9', tenant: 'A', tsMs: 1004, cost: 0 }, // LOCKED_OUT
            { id: '10', tenant: 'A', tsMs: 1005, cost: 3 },// ADMITTED -> drains A to 0 at 1005!
            { id: 'f1', tenant: 'A', tsMs: 1006, cost: 4 },
            { id: 'f2', tenant: 'A', tsMs: 1007, cost: 4 },
            { id: 'f3', tenant: 'A', tsMs: 1008, cost: 4 },
            { id: 'f4', tenant: 'A', tsMs: 1009, cost: 4 },
            { id: 'f5', tenant: 'A', tsMs: 1010, cost: 4 },
            { id: 'f6', tenant: 'A', tsMs: 1011, cost: 4 },
            { id: 'f7', tenant: 'A', tsMs: 1012, cost: 3 }, // 7 x 1ms * (3000/7000) = 3 exact! Float gives 2.9999999999999996 < 3!
          ],
        },
      ];
      const rng = mulberry32(70707);
      const tenants = ['T1', 'T2'];
      for (let k = 0; k < 25; k++) {
        let tsMs = 0;
        const requests = Array.from({ length: 22 }, (_, i) => {
          tsMs += Math.floor(rng() * 500);
          return {
            id: `r${i}`,
            tenant: tenants[Math.floor(rng() * tenants.length)],
            tsMs,
            cost: Math.floor(rng() * 6),
          };
        });
        tests.push({
          cluster: { capacityUnits: 5, refillUnits: 3000, periodSec: 7 },
          tenantSpec: { capacityUnits: 4, refillUnits: 2000, periodSec: 3 },
          maxStrikes: 2,
          lockoutSec: 1,
          requests,
        });
      }
      return tests;
    },
  },

  'dependency-dag': {
    hostCode: HOST_DAG,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`TaskCatalog\` class (do NOT redeclare \`TaskCatalog\`):

\`\`\`js
${HOST_DAG}
\`\`\`

Specification for \`solve(input)\`:
Simulate a discrete-time DAG workflow executor with CPU backfilling, retry backoffs, join policies, and live cancellation.
\`input\` has shape \`{ maxCpu, specs, events }\` (\`maxCpu >= 1\`):
Instantiate \`const catalog = new TaskCatalog(specs)\`, where each spec has \`{ id, deps, cpu, durationMs, maxRetries, backoffSec, policy }\` (\`1 <= cpu <= maxCpu\`, \`durationMs >= 1\`, \`maxRetries >= 0\`, \`backoffSec >= 0\`, acyclic \`deps\`):
- Terminal statuses are \`"SUCCEEDED"\`, \`"FAILED"\`, \`"SKIPPED"\`, and \`"CANCELLED"\`.
- Once every upstream task in \`deps\` is terminal, a pending task resolves immediately according to \`policy\`:
  - \`"ALL_SUCCESS"\`: becomes \`"READY"\` iff all \`deps\` are \`"SUCCEEDED"\` (empty \`deps\` is \`"READY"\` at \`t = 0\`); else \`"SKIPPED"\`.
  - \`"ALL_SETTLED"\`: becomes \`"READY"\` iff \`deps\` is empty or at least one dep is \`"SUCCEEDED"\` or \`"FAILED"\` (if all deps were \`"SKIPPED"\`/\`"CANCELLED"\`, becomes \`"SKIPPED"\`).
  - \`"ON_FAILURE"\`: becomes \`"READY"\` iff \`deps\` is non-empty and at least one dep is \`"FAILED"\` (exhausted retries, NOT \`"CANCELLED"\`/\`"SKIPPED"\`); else \`"SKIPPED"\`.
  (\`"SKIPPED"\` cascades transitively at the same timestamp before dispatching.)
- \`events\`:
  - \`{ type: "INJECT_FAIL", taskId, attempt }\` (1-based \`attempt\`): declarative fault rule causing \`taskId\`'s \`attempt\`-th run to fail upon completion. If \`attempt <= maxRetries\`, task releases CPU and enters \`"BACKOFF"\` until \`endMs + backoffSec * 1000\`, re-entering \`"READY"\` at that timestamp; otherwise becomes \`"FAILED"\`.
  - \`{ tsMs, type: "CANCEL", taskId }\`: processed at \`tsMs\` after completions and backoff expirations at \`tsMs\`, before new dispatches at \`tsMs\`. Non-terminal \`taskId\` immediately becomes \`"CANCELLED"\` at \`tsMs\` (aborting and freeing CPU immediately if running) and cascades downstream skips.
- Dispatch at timestamp \`t\`: among currently \`"READY"\` tasks fitting in remaining CPU (\`cpu <= freeCpu\`), repeatedly start the task with highest \`cpu\`, breaking ties by earliest timestamp it most recently became \`"READY"\`, then ascending UTF-16 \`id\` (backfilling smaller tasks when larger ones do not fit).

Return \`{ makespanMs, tasks }\` where \`makespanMs\` is the maximum terminal timestamp (or \`0\` if empty) and \`tasks\` lists \`{ id, status, attempts, terminalMs }\` sorted by \`id\` ascending UTF-16.`,
    oracle(input) {
      const { maxCpu, specs, events } = input;
      if (!specs.length) return { makespanMs: 0, tasks: [] };
      const catalog = instantiateHost(HOST_DAG, 'TaskCatalog', specs);
      const failSet = new Set();
      const cancels = [];
      for (const e of events) {
        if (e.type === 'INJECT_FAIL') failSet.add(`${e.taskId}#${e.attempt}`);
        else if (e.type === 'CANCEL') cancels.push(e);
      }
      cancels.sort((a, b) => a.tsMs - b.tsMs);

      const TERM = new Set(['SUCCEEDED', 'FAILED', 'SKIPPED', 'CANCELLED']);
      const st = new Map();
      for (const id of catalog.allIds()) {
        st.set(id, {
          spec: catalog.getSpec(id),
          state: 'PENDING',
          attempts: 0,
          readyMs: 0,
          runEndMs: null,
          backEndMs: null,
          terminalMs: null,
        });
      }
      let usedCpu = 0;

      const propagate = (now) => {
        let changed = true;
        while (changed) {
          changed = false;
          for (const r of st.values()) {
            if (r.state !== 'PENDING') continue;
            const deps = r.spec.deps;
            if (!deps.every(d => TERM.has(st.get(d).state))) continue;
            changed = true;
            let go = false;
            if (r.spec.policy === 'ALL_SUCCESS') go = deps.every(d => st.get(d).state === 'SUCCEEDED');
            else if (r.spec.policy === 'ALL_SETTLED') go = deps.length === 0 || deps.some(d => ['SUCCEEDED', 'FAILED'].includes(st.get(d).state));
            else if (r.spec.policy === 'ON_FAILURE') go = deps.length > 0 && deps.some(d => st.get(d).state === 'FAILED');
            if (go) { r.state = 'READY'; r.readyMs = now; }
            else { r.state = 'SKIPPED'; r.terminalMs = now; }
          }
        }
      };

      const dispatch = (now) => {
        while (true) {
          const fit = [...st.values()].filter(r => r.state === 'READY' && r.spec.cpu <= maxCpu - usedCpu);
          if (!fit.length) break;
          fit.sort((a, b) =>
            (b.spec.cpu - a.spec.cpu) ||
            (a.readyMs - b.readyMs) ||
            (a.spec.id < b.spec.id ? -1 : a.spec.id > b.spec.id ? 1 : 0)
          );
          const pick = fit[0];
          pick.state = 'RUNNING';
          pick.attempts += 1;
          pick.runEndMs = now + pick.spec.durationMs;
          usedCpu += pick.spec.cpu;
        }
      };

      let cIdx = 0;
      const applyCancelsAt = (now) => {
        while (cIdx < cancels.length && cancels[cIdx].tsMs === now) {
          const ev = cancels[cIdx++];
          const r = st.get(ev.taskId);
          if (r && !TERM.has(r.state)) {
            if (r.state === 'RUNNING') { usedCpu -= r.spec.cpu; r.runEndMs = null; }
            r.backEndMs = null;
            r.state = 'CANCELLED';
            r.terminalMs = now;
          }
        }
      };

      propagate(0);
      applyCancelsAt(0);
      propagate(0);
      dispatch(0);

      while (true) {
        let next = Infinity;
        for (const r of st.values()) {
          if (r.state === 'RUNNING' && r.runEndMs < next) next = r.runEndMs;
          if (r.state === 'BACKOFF' && r.backEndMs < next) next = r.backEndMs;
        }
        if (cIdx < cancels.length && cancels[cIdx].tsMs < next) next = cancels[cIdx].tsMs;
        if (!Number.isFinite(next)) break;

        for (const r of st.values()) {
          if (r.state === 'RUNNING' && r.runEndMs === next) {
            usedCpu -= r.spec.cpu;
            r.runEndMs = null;
            if (!failSet.has(`${r.spec.id}#${r.attempts}`)) {
              r.state = 'SUCCEEDED';
              r.terminalMs = next;
            } else if (r.attempts <= r.spec.maxRetries) {
              r.state = 'BACKOFF';
              r.backEndMs = next + r.spec.backoffSec * 1000;
            } else {
              r.state = 'FAILED';
              r.terminalMs = next;
            }
          }
        }
        for (const r of st.values()) {
          if (r.state === 'BACKOFF' && r.backEndMs === next) {
            r.backEndMs = null;
            r.state = 'READY';
            r.readyMs = next;
          }
        }
        propagate(next);
        applyCancelsAt(next);
        propagate(next);
        dispatch(next);
      }

      let makespanMs = 0;
      const out = [...st.values()].map(r => {
        if (r.terminalMs > makespanMs) makespanMs = r.terminalMs;
        return { id: r.spec.id, status: r.state, attempts: r.attempts, terminalMs: r.terminalMs };
      });
      out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { makespanMs, tasks: out };
    },
    buildTests() {
      const tests = [
        {
          maxCpu: 4,
          specs: [
            { id: 'A', deps: [], cpu: 3, durationMs: 500, maxRetries: 1, backoffSec: 0, policy: 'ALL_SUCCESS' },
            { id: 'B', deps: [], cpu: 3, durationMs: 400, maxRetries: 0, backoffSec: 0, policy: 'ALL_SUCCESS' },
            { id: 'small', deps: [], cpu: 1, durationMs: 200, maxRetries: 0, backoffSec: 0, policy: 'ALL_SUCCESS' },
            { id: 'afterB_settle', deps: ['B'], cpu: 1, durationMs: 100, maxRetries: 0, backoffSec: 0, policy: 'ALL_SETTLED' },
            { id: 'afterB_fail', deps: ['B'], cpu: 1, durationMs: 100, maxRetries: 0, backoffSec: 0, policy: 'ON_FAILURE' },
          ],
          events: [
            { type: 'INJECT_FAIL', taskId: 'A', attempt: 1 },
            { tsMs: 600, type: 'CANCEL', taskId: 'B' },
          ],
        },
      ];
      const rng = mulberry32(80808);
      const ids = ['J1', 'j1', 'J2', 'j2', 'J3', 'J4'];
      const pols = ['ALL_SUCCESS', 'ALL_SETTLED', 'ON_FAILURE'];
      for (let k = 0; k < 25; k++) {
        const maxCpu = 3 + Math.floor(rng() * 3);
        const specs = ids.map((id, idx) => ({
          id,
          deps: ids.slice(0, idx).filter(() => rng() < 0.35),
          cpu: 1 + Math.floor(rng() * maxCpu),
          durationMs: 200 + Math.floor(rng() * 5) * 100,
          maxRetries: Math.floor(rng() * 3),
          backoffSec: Math.floor(rng() * 2),
          policy: idx === 0 ? 'ALL_SUCCESS' : pols[Math.floor(rng() * pols.length)],
        }));
        const events = [];
        for (const id of ids) {
          if (rng() < 0.4) events.push({ type: 'INJECT_FAIL', taskId: id, attempt: 1 });
          if (rng() < 0.2) events.push({ type: 'INJECT_FAIL', taskId: id, attempt: 2 });
          if (rng() < 0.25) events.push({ tsMs: Math.floor(rng() * 8) * 100, type: 'CANCEL', taskId: id });
        }
        tests.push({ maxCpu, specs, events });
      }
      return tests;
    },
  },

  'reactive-sheet': {
    hostCode: HOST_SHEET,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`FormulaGraph\` class (do NOT redeclare \`FormulaGraph\`):

\`\`\`js
${HOST_SHEET}
\`\`\`

Specification for \`solve(input)\`:
Evaluate a glitch-free reactive integer spreadsheet with clamps, atomic cycle/error rollback, and hysteresis threshold watchers.
\`input\` has shape \`{ ops }\`:
Instantiate \`const graph = new FormulaGraph()\`:
- Unset cells read as \`0\` when referenced by formulas, do not appear in output \`cells\`, and do not have clamps applied until defined via \`SET_CONST\` or \`SET_FORMULA\`.
- Defined cells compute their raw value (\`SET_CONST\` value, or \`SET_FORMULA\` with \`op\` in \`["ADD", "SUB", "MUL", "DIV", "MAX", "MIN"]\` over \`args\` of \`{ kind: "lit", value }\` or \`{ kind: "ref", cell }\`, where \`DIV\` truncates toward zero normalizing \`-0\` to \`0\`, and division by \`0\` is an error), then clamp to \`[minVal, maxVal]\` if a clamp is configured on that cell. Downstream formulas always read clamped effective values.
- **Glitch-free atomic propagation**:
  - Every \`SET_CONST\`, \`SET_FORMULA\`, \`SET_CLAMP\`, or \`CLEAR_CLAMP\` must check cycles across defined cells and evaluate in topological order.
  - If an edit introduces any dependency cycle (\`"ERR_CYCLE"\`) or triggers division-by-zero in any cell (\`"ERR_DIV0"\`, with \`"ERR_CYCLE"\` taking precedence over \`"ERR_DIV0"\`), roll back \`graph\` and all cell values/watchers completely and record that error code; otherwise commit and record \`"OK"\`.
- **Hysteresis watchers** (\`{ type: "WATCH", cell, high, low }\`, \`low <= high\`):
  - Initializes (or replaces) a watcher on \`cell\` without emitting an alert on \`WATCH\` itself, setting initial state from \`cell\`'s current effective value \`v\` (\`0\` if unset): \`"HIGH"\` if \`v >= high\`, else \`"LOW"\` if \`v <= low\`, else \`"MID"\`. Records \`"OK"\`.
  - After each committed mutation wave settles, inspect watched cells in ascending UTF-16 order: if \`v >= high\` and watcher state \`!== "HIGH"\`, set state \`"HIGH"\` and emit \`{ opIndex, cell, state: "HIGH", value: v }\`; else if \`v <= low\` and watcher state \`!== "LOW"\`, set state \`"LOW"\` and emit \`{ opIndex, cell, state: "LOW", value: v }\` (values strictly between \`low\` and \`high\` preserve prior watcher state).

Return \`{ statuses, alerts, cells }\` where \`cells\` lists \`{ cell, value }\` for defined cells sorted by \`cell\` ascending UTF-16.`,
    oracle(input) {
      const { ops } = input;
      const graph = instantiateHost(HOST_SHEET, 'FormulaGraph');
      let eff = new Map();
      const watchers = new Map();
      const statuses = [];
      const alerts = [];

      const clampVal = (cell, raw) => {
        let v = Object.is(raw, -0) ? 0 : raw;
        const c = graph.getClamp(cell);
        if (c) {
          if (v < c.minVal) v = c.minVal;
          if (v > c.maxVal) v = c.maxVal;
        }
        return Object.is(v, -0) ? 0 : v;
      };

      const recompute = () => {
        const defined = new Set(graph.definedCells());
        const visit = new Map();
        const order = [];
        let cycle = false;
        const dfs = (u) => {
          visit.set(u, 1);
          const d = graph.getDef(u);
          if (d && d.kind === 'formula') {
            for (const dep of d.deps) {
              if (dep === u) { cycle = true; return; }
              if (defined.has(dep)) {
                const st = visit.get(dep) ?? 0;
                if (st === 1) { cycle = true; return; }
                if (st === 0) { dfs(dep); if (cycle) return; }
              }
            }
          }
          visit.set(u, 2);
          order.push(u);
        };
        for (const c of defined) {
          if ((visit.get(c) ?? 0) === 0) { dfs(c); if (cycle) return { err: 'ERR_CYCLE' }; }
        }
        const nextEff = new Map();
        for (const c of order) {
          const d = graph.getDef(c);
          let raw;
          if (d.kind === 'const') raw = d.value;
          else {
            const vals = d.args.map(a => (a.kind === 'lit' ? a.value : (nextEff.get(a.cell) ?? 0)));
            if (d.op === 'ADD') raw = vals.reduce((s, x) => s + x, 0);
            else if (d.op === 'SUB') raw = vals[0] - vals[1];
            else if (d.op === 'MUL') raw = vals.reduce((s, x) => s * x, 1);
            else if (d.op === 'DIV') {
              if (vals[1] === 0) return { err: 'ERR_DIV0' };
              raw = Math.trunc(vals[0] / vals[1]);
            } else if (d.op === 'MAX') raw = Math.max(...vals);
            else if (d.op === 'MIN') raw = Math.min(...vals);
          }
          nextEff.set(c, clampVal(c, raw));
        }
        return { err: null, nextEff };
      };

      ops.forEach((op, opIndex) => {
        if (op.type === 'WATCH') {
          const v = eff.get(op.cell) ?? 0;
          const st = v >= op.high ? 'HIGH' : (v <= op.low ? 'LOW' : 'MID');
          watchers.set(op.cell, { high: op.high, low: op.low, state: st });
          statuses.push('OK');
          return;
        }
        const snap = graph.snapshotState();
        if (op.type === 'SET_CONST') graph.setConst(op.cell, op.value);
        else if (op.type === 'SET_FORMULA') graph.setFormula(op.cell, op.expr.op, op.expr.args);
        else if (op.type === 'SET_CLAMP') graph.setClamp(op.cell, op.minVal, op.maxVal);
        else if (op.type === 'CLEAR_CLAMP') graph.clearClamp(op.cell);

        const res = recompute();
        if (res.err) {
          graph.restoreState(snap);
          statuses.push(res.err);
          return;
        }
        eff = res.nextEff;
        statuses.push('OK');

        for (const c of [...watchers.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
          const w = watchers.get(c);
          const v = eff.get(c) ?? 0;
          if (v >= w.high && w.state !== 'HIGH') {
            w.state = 'HIGH';
            alerts.push({ opIndex, cell: c, state: 'HIGH', value: v });
          } else if (v <= w.low && w.state !== 'LOW') {
            w.state = 'LOW';
            alerts.push({ opIndex, cell: c, state: 'LOW', value: v });
          }
        }
      });

      const cells = [...eff.entries()]
        .map(([cell, value]) => ({ cell, value }))
        .sort((a, b) => (a.cell < b.cell ? -1 : a.cell > b.cell ? 1 : 0));
      return { statuses, alerts, cells };
    },
    buildTests() {
      const tests = [
        {
          ops: [
            { type: 'SET_CONST', cell: 'A', value: 0 },
            { type: 'SET_FORMULA', cell: 'B', expr: { op: 'ADD', args: [{ kind: 'ref', cell: 'A' }] } },
            { type: 'SET_FORMULA', cell: 'C', expr: { op: 'SUB', args: [{ kind: 'lit', value: 0 }, { kind: 'ref', cell: 'A' }] } },
            { type: 'SET_FORMULA', cell: 'D', expr: { op: 'ADD', args: [{ kind: 'ref', cell: 'B' }, { kind: 'ref', cell: 'C' }] } },
            { type: 'WATCH', cell: 'D', high: 1, low: -1 },
            { type: 'SET_CONST', cell: 'A', value: 50 }, // diamond settles at D=0 -> 0 alerts!
            { type: 'WATCH', cell: 'A', high: 10, low: 5 },
            { type: 'SET_CONST', cell: 'A', value: 7 },
            { type: 'SET_CONST', cell: 'A', value: 12 }, // stays HIGH, no duplicate alert!
            { type: 'SET_CONST', cell: 'A', value: 5 },  // LOW!
            { type: 'SET_FORMULA', cell: 'Q', expr: { op: 'DIV', args: [{ kind: 'lit', value: 20 }, { kind: 'ref', cell: 'A' }] } },
            { type: 'SET_CLAMP', cell: 'A', minVal: -5, maxVal: 0 }, // ERR_DIV0 -> rolled back!
            { type: 'SET_FORMULA', cell: 'A', expr: { op: 'DIV', args: [{ kind: 'ref', cell: 'Q' }, { kind: 'lit', value: 0 }] } }, // ERR_CYCLE wins!
          ],
        },
      ];
      const rng = mulberry32(90909);
      const cs = ['C1', 'c1', 'C2', 'c2', 'C3'];
      for (let k = 0; k < 25; k++) {
        const ops = [];
        for (let s = 0; s < 22; s++) {
          const cell = cs[Math.floor(rng() * cs.length)];
          const p = rng();
          if (p < 0.30) ops.push({ type: 'SET_CONST', cell, value: Math.floor(rng() * 24) - 10 });
          else if (p < 0.65) {
            const fop = ['ADD', 'SUB', 'MUL', 'DIV', 'MAX', 'MIN'][Math.floor(rng() * 6)];
            const ar = (fop === 'SUB' || fop === 'DIV') ? 2 : (1 + Math.floor(rng() * 3));
            const args = Array.from({ length: ar }, () => (
              rng() < 0.4 ? { kind: 'lit', value: Math.floor(rng() * 11) - 4 } : { kind: 'ref', cell: cs[Math.floor(rng() * cs.length)] }
            ));
            ops.push({ type: 'SET_FORMULA', cell, expr: { op: fop, args } });
          } else if (p < 0.80) {
            const lo = Math.floor(rng() * 16) - 8;
            ops.push({ type: 'SET_CLAMP', cell, minVal: lo, maxVal: lo + Math.floor(rng() * 12) });
          } else if (p < 0.88) ops.push({ type: 'CLEAR_CLAMP', cell });
          else {
            const lo = Math.floor(rng() * 14) - 7;
            ops.push({ type: 'WATCH', cell, high: lo + Math.floor(rng() * 8), low: lo });
          }
        }
        tests.push({ ops });
      }
      return tests;
    },
  },

  'undo-journal': {
    hostCode: HOST_JOURNAL,
    spec: `Implement \`function solve(input)\` and \`function runTests(solve)\` in plain JavaScript (ES2022, no TypeScript annotations) on top of the pre-loaded read-only \`DocBuffer\` class (do NOT redeclare \`DocBuffer\`):

\`\`\`js
${HOST_JOURNAL}
\`\`\`

Specification for \`solve(input)\`:
Build a transactional undo/redo document controller with bounded history capacity.
\`input\` has shape \`{ maxUndo, ops }\` (\`maxUndo >= 1\`):
Instantiate \`const buf = new DocBuffer()\`, starting empty at transaction nesting depth \`0\` with empty undo and redo stacks:
1. \`{ type: "PUT", key, value }\` and \`{ type: "DEL", key }\` always return \`"OK"\`:
   - At depth \`0\`, push an undo snapshot and clear redo **only** if the operation actually changed \`buf\` (\`PUT\` of new key or \`!==\` value; \`DEL\` of existing key); evict oldest undo entry whenever undo depth exceeds \`maxUndo\`.
   - At depth \`> 0\`, mutate \`buf\` directly without touching undo/redo stacks yet.
2. \`TX_BEGIN\` opens a nested transaction checkpoint and returns \`"OK"\`.
   \`TX_ABORT\` returns \`"ERR"\` at depth \`0\`; otherwise restores \`buf\` to the matching \`TX_BEGIN\` checkpoint, decrements depth, leaves undo/redo stacks untouched, and returns \`"OK"\`.
   \`TX_COMMIT\` returns \`"ERR"\` at depth \`0\`; otherwise decrements depth, and when depth reaches \`0\` pushes a single compound undo entry (clearing redo and enforcing \`maxUndo\`) **if and only if** \`buf\`'s net key-value contents differ from before the outermost \`TX_BEGIN\`. Returns \`"OK"\`.
3. \`UNDO\` and \`REDO\` return \`"ERR_ACTIVE_TX"\` when depth \`> 0\`. At depth \`0\`, return \`"EMPTY"\` if the corresponding stack is empty; otherwise restore one step, push the inverse onto the opposite stack (enforcing \`maxUndo\` on undo), and return \`"OK"\`.

Leave any unclosed transactions as-is in \`buf\` at the end of \`ops\`.
Return \`{ statuses, undoDepth, redoDepth, doc }\` where \`doc\` is a plain object with keys sorted in ascending UTF-16 order.`,
    oracle(input) {
      const { maxUndo, ops } = input;
      const buf = instantiateHost(HOST_JOURNAL, 'DocBuffer');
      const undo = [];
      const redo = [];
      const txs = [];

      const snapEq = (a, b) => {
        if (a.length !== b.length) return false;
        const m = new Map(b);
        return a.every(([k, v]) => m.has(k) && m.get(k) === v);
      };
      const pushUndo = (beforeEntries) => {
        undo.push(beforeEntries);
        redo.length = 0;
        while (undo.length > maxUndo) undo.shift();
      };

      const statuses = [];
      for (const op of ops) {
        if (op.type === 'PUT') {
          const changed = !buf.has(op.key) || buf.get(op.key) !== op.value;
          if (changed) {
            const before = structuredClone(buf.entries());
            buf.put(op.key, op.value);
            if (txs.length === 0) pushUndo(before);
          }
          statuses.push('OK');
        } else if (op.type === 'DEL') {
          if (buf.has(op.key)) {
            const before = structuredClone(buf.entries());
            buf.remove(op.key);
            if (txs.length === 0) pushUndo(before);
          }
          statuses.push('OK');
        } else if (op.type === 'TX_BEGIN') {
          txs.push(structuredClone(buf.entries()));
          statuses.push('OK');
        } else if (op.type === 'TX_ABORT') {
          if (!txs.length) statuses.push('ERR');
          else { buf.replaceAll(txs.pop()); statuses.push('OK'); }
        } else if (op.type === 'TX_COMMIT') {
          if (!txs.length) statuses.push('ERR');
          else {
            const outer = txs.pop();
            if (txs.length === 0 && !snapEq(outer, buf.entries())) pushUndo(outer);
            statuses.push('OK');
          }
        } else if (op.type === 'UNDO') {
          if (txs.length > 0) statuses.push('ERR_ACTIVE_TX');
          else if (!undo.length) statuses.push('EMPTY');
          else {
            redo.push(structuredClone(buf.entries()));
            buf.replaceAll(undo.pop());
            statuses.push('OK');
          }
        } else if (op.type === 'REDO') {
          if (txs.length > 0) statuses.push('ERR_ACTIVE_TX');
          else if (!redo.length) statuses.push('EMPTY');
          else {
            undo.push(structuredClone(buf.entries()));
            while (undo.length > maxUndo) undo.shift();
            buf.replaceAll(redo.pop());
            statuses.push('OK');
          }
        }
      }
      const entries = buf.entries().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      const doc = {};
      for (const [k, v] of entries) doc[k] = v;
      return { statuses, undoDepth: undo.length, redoDepth: redo.length, doc };
    },
    buildTests() {
      const tests = [
        {
          maxUndo: 2,
          ops: [
            { type: 'PUT', key: 'a', value: 1 },
            { type: 'PUT', key: 'b', value: 2 },
            { type: 'UNDO' },
            { type: 'PUT', key: 'a', value: 1 },
            { type: 'DEL', key: 'none' },
            { type: 'TX_BEGIN' },
            { type: 'PUT', key: 'tmp', value: 9 },
            { type: 'UNDO' },
            { type: 'TX_BEGIN' },
            { type: 'PUT', key: 'a', value: 99 },
            { type: 'TX_ABORT' },
            { type: 'DEL', key: 'tmp' },
            { type: 'TX_COMMIT' },
            { type: 'REDO' },
          ],
        },
      ];
      const rng = mulberry32(12121);
      const ks = ['K1', 'k1', 'K2'];
      for (let k = 0; k < 25; k++) {
        const ops = [];
        for (let s = 0; s < 24; s++) {
          const key = ks[Math.floor(rng() * ks.length)];
          const p = rng();
          if (p < 0.28) ops.push({ type: 'PUT', key, value: Math.floor(rng() * 4) });
          else if (p < 0.42) ops.push({ type: 'DEL', key });
          else if (p < 0.56) ops.push({ type: 'TX_BEGIN' });
          else if (p < 0.70) ops.push({ type: 'TX_COMMIT' });
          else if (p < 0.80) ops.push({ type: 'TX_ABORT' });
          else if (p < 0.90) ops.push({ type: 'UNDO' });
          else ops.push({ type: 'REDO' });
        }
        tests.push({ maxUndo: 1 + Math.floor(rng() * 3), ops });
      }
      return tests;
    },
  },
};

export const ASSAY_TASKS = Object.keys(ASSAY_TASK_MAP);

export function buildTurn1Prompt(taskId) {
  const t = ASSAY_TASK_MAP[taskId];
  assert.ok(t, `Unknown task ${taskId}`);
  return `${t.spec}

Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (\`assert\` from \`node:assert/strict\` is pre-bound globally; no external packages, no TypeScript syntax, do NOT redeclare the host class). Return plain JSON-serializable numbers/strings/booleans/arrays/objects (not BigInts).
- Define top-level \`function solve(input)\` and top-level \`function runTests(solve)\` (which calls \`solve\` and throws an Error if any expectation fails; do not invoke \`runTests\` at top level).
- Return your complete code inside a single fenced \`\`\`js ... \`\`\` block.`;
}

export function buildSelfTestFailurePrompt(errorMessage) {
  return [
    'Finish gate refused: `runTests(solve)` threw an error:',
    errorMessage,
    '',
    'Fix `solve` and/or `runTests(solve)` so your implementation and tests satisfy every clause of the specification, and return the complete updated code inside a single fenced ```js ... ``` block.',
  ].join('\n');
}

export function buildBlindRecheckPrompt() {
  return [
    'Finish gate held for mandatory second-pass review: `runTests(solve)` passed on your initial submission.',
    'Carefully review your `solve` implementation and `runTests(solve)` test suite against every boundary condition, host method contract, unit conversion, tie-breaker, and rollback/cleanup rule in the specification.',
    'Fix any subtle defects you find, strengthen `runTests(solve)`, and return the complete updated `solve` and `runTests` inside a single fenced ```js ... ``` block.',
  ].join('\n');
}

// Precompute and cache test suites per task for fast, deterministic grading
const CACHED_VECTORS = new Map();
export function getTaskVectors(taskId) {
  if (!CACHED_VECTORS.has(taskId)) {
    const t = ASSAY_TASK_MAP[taskId];
    assert.ok(t, `Unknown task ${taskId}`);
    const vectors = t.buildTests();
    CACHED_VECTORS.set(taskId, vectors);
  }
  return CACHED_VECTORS.get(taskId);
}

export function gradeSubmission(taskId, rawCode, cutoff = false) {
  if (cutoff) return { mark: 'C', reason: 'cutoff' };
  if (!rawCode) return { mark: 'I', reason: 'missing_js_block' };
  const t = ASSAY_TASK_MAP[taskId];
  let solveFn;
  try {
    solveFn = loadSolveInSandbox(rawCode, { hostCode: t.hostCode, timeoutMs: 350 });
  } catch (err) {
    return { mark: 'I', reason: 'compile_error: ' + String(err?.message || err).slice(0, 160) };
  }
  const vectors = getTaskVectors(taskId);
  for (let i = 0; i < vectors.length; i++) {
    const vec = vectors[i];
    const expected = JSON.parse(JSON.stringify(t.oracle(structuredClone(vec))));
    let actual;
    try {
      actual = solveFn(structuredClone(vec));
    } catch (err) {
      return { mark: 'F', reason: `runtime_error_${i}: ` + String(err?.message || err).slice(0, 160) };
    }
    try {
      assert.deepStrictEqual(actual, expected);
    } catch {
      return {
        mark: 'F',
        reason: `mismatch_${i}: got ${JSON.stringify(actual).slice(0, 120)} vs exp ${JSON.stringify(expected).slice(0, 120)}`,
      };
    }
  }
  return { mark: 'P', reason: 'ok' };
}
