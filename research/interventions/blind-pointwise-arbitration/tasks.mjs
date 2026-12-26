// Ten stateful/algorithmic tasks with #private-encapsulated host classes,
// zero-oracle 300-trace minimal-first input samplers (for arbitrator.mjs),
// and disjoint hidden reference test suites + exact oracles (for offline grading).
import assert from 'node:assert/strict';
import vm from 'node:vm';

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
  const abs = neg ? -numBig : numBig;
  const q = abs / denBig;
  const r = abs % denBig;
  const twice = r * 2n;
  let res = q;
  if (twice > denBig || (twice === denBig && q % 2n === 1n)) res = q + 1n;
  return Number(neg ? -res : res) || 0;
}

function evalHostClass(hostCode, className) {
  const ctx = vm.createContext({ Map, Set, Array, Object, Math, Number, String, Boolean, Error, structuredClone });
  new vm.Script(hostCode).runInContext(ctx);
  return vm.runInContext(className, ctx);
}

// ---------------------------------------------------------------------------
// Host classes (#private state + mutation counters)
// ---------------------------------------------------------------------------

const HOST_NUMA = `
class NumaCluster {
  #sockets;
  #jobs = new Map();
  #evictCalls = 0;

  constructor(socketCaps) {
    this.#sockets = socketCaps.map((c, idx) => ({
      socket: idx,
      capCores: c.cores,
      capMemGb: c.memGb,
      usedCores: 0,
      usedMemGb: 0,
    }));
  }
  socketSnapshot() {
    return this.#sockets.map(s => ({ ...s }));
  }
  placeJob(jobId, tier, slices) {
    if (this.#jobs.has(jobId)) throw new Error('Duplicate job ' + jobId);
    for (const sl of slices) {
      const s = this.#sockets[sl.socket];
      if (!s || s.usedCores + sl.cores > s.capCores || s.usedMemGb + sl.memGb > s.capMemGb) {
        throw new Error('Socket capacity exceeded on ' + sl.socket);
      }
    }
    for (const sl of slices) {
      this.#sockets[sl.socket].usedCores += sl.cores;
      this.#sockets[sl.socket].usedMemGb += sl.memGb;
    }
    this.#jobs.set(jobId, {
      jobId,
      tier,
      pinned: false,
      active: true,
      slices: slices.map(x => ({ ...x })),
    });
  }
  setPinned(jobId, pinned) {
    const j = this.#jobs.get(jobId);
    if (!j || !j.active) return false;
    j.pinned = Boolean(pinned);
    return true;
  }
  removeJob(jobId, asPreemption = false) {
    const j = this.#jobs.get(jobId);
    if (!j || !j.active) return false;
    j.active = false;
    for (const sl of j.slices) {
      this.#sockets[sl.socket].usedCores -= sl.cores;
      this.#sockets[sl.socket].usedMemGb -= sl.memGb;
    }
    if (asPreemption) this.#evictCalls += 1;
    return true;
  }
  hasEverSeen(jobId) {
    return this.#jobs.has(jobId);
  }
  activeJobs() {
    return [...this.#jobs.values()].filter(j => j.active).map(j => ({
      ...j,
      slices: j.slices.map(x => ({ ...x })),
    }));
  }
  preemptCount() {
    return this.#evictCalls;
  }
}
globalThis.NumaCluster = NumaCluster;
`.trim();

const HOST_AMM = `
class TickPoolBook {
  #positions = new Map();
  #feeAccruals = 0;

  openPosition(id, tickLo, tickHi, liquidity) {
    if (this.#positions.has(id)) return false;
    this.#positions.set(id, { id, tickLo, tickHi, liquidity, feesCents: 0, active: true });
    return true;
  }
  creditFee(id, cents) {
    const p = this.#positions.get(id);
    if (!p || !p.active) throw new Error('Inactive position ' + id);
    if (cents > 0) {
      p.feesCents += cents;
      this.#feeAccruals += 1;
    }
  }
  closePosition(id) {
    const p = this.#positions.get(id);
    if (!p || !p.active) return null;
    p.active = false;
    return { ...p };
  }
  activeOverlappingClosed(lo, hi) {
    return [...this.#positions.values()]
      .filter(p => p.active && p.tickLo <= hi && p.tickHi >= lo)
      .map(p => ({ ...p }));
  }
  allActive() {
    return [...this.#positions.values()].filter(p => p.active).map(p => ({ ...p }));
  }
  feeCreditCalls() {
    return this.#feeAccruals;
  }
}
globalThis.TickPoolBook = TickPoolBook;
`.trim();

const HOST_SHEET = `
class FormulaSheet {
  #defs = new Map();
  #cache = new Map();
  #commits = 0;
  #invalidations = 0;

  getDef(cell) {
    const d = this.#defs.get(cell);
    return d ? structuredClone(d) : null;
  }
  commitDef(cell, expr) {
    this.#defs.set(cell, structuredClone(expr));
    this.#commits += 1;
  }
  readCache(cell) {
    return this.#cache.has(cell) ? this.#cache.get(cell) : null;
  }
  writeCache(cell, val) {
    this.#cache.set(cell, val);
  }
  invalidateCache(cell) {
    if (this.#cache.delete(cell)) this.#invalidations += 1;
  }
  allCells() {
    return [...this.#defs.keys()].sort();
  }
  stats() {
    return { commits: this.#commits, invalidations: this.#invalidations };
  }
}
globalThis.FormulaSheet = FormulaSheet;
`.trim();

const HOST_MARGIN = `
class MarginAccount {
  #cashCents = 0;
  #positions = new Map();
  #prices = new Map();
  #specs = new Map();
  #liqSteps = 0;

  initAsset(symbol, priceCents, haircutBps, maintBps) {
    this.#specs.set(symbol, { symbol, haircutBps, maintBps });
    this.#prices.set(symbol, priceCents);
    this.#positions.set(symbol, 0);
  }
  setCash(cents) { this.#cashCents = cents; }
  cash() { return this.#cashCents; }
  setPrice(symbol, priceCents) { this.#prices.set(symbol, priceCents); }
  price(symbol) { return this.#prices.get(symbol); }
  spec(symbol) { return { ...this.#specs.get(symbol) }; }
  qty(symbol) { return this.#positions.get(symbol) ?? 0; }
  setQty(symbol, q, isLiq = false) {
    this.#positions.set(symbol, q);
    if (isLiq) this.#liqSteps += 1;
  }
  symbols() { return [...this.#specs.keys()].sort(); }
  liqCount() { return this.#liqSteps; }
}
globalThis.MarginAccount = MarginAccount;
`.trim();

const HOST_CDN = `
class TieredCacheStore {
  #tiers = { EDGE: new Map(), SHIELD: new Map() };
  #evictions = 0;

  readRaw(tier, key) {
    const e = this.#tiers[tier].get(key);
    return e ? { ...e } : null;
  }
  upsertRaw(tier, key, entry) {
    this.#tiers[tier].delete(key);
    this.#tiers[tier].set(key, { ...entry, key });
  }
  touchLru(tier, key) {
    const m = this.#tiers[tier];
    if (!m.has(key)) return false;
    const v = m.get(key);
    m.delete(key);
    m.set(key, v);
    return true;
  }
  deleteRaw(tier, key, countAsEviction = false) {
    const ok = this.#tiers[tier].delete(key);
    if (ok && countAsEviction) this.#evictions += 1;
    return ok;
  }
  entriesInLruOrder(tier) {
    return [...this.#tiers[tier].values()].map(e => ({ ...e }));
  }
  evictionCount() {
    return this.#evictions;
  }
}
globalThis.TieredCacheStore = TieredCacheStore;
`.trim();

const HOST_DRR = `
class FlowQueueBank {
  #flows = new Map();
  #drops = 0;

  ensureFlow(flowId, quantum, capBytes, dropPolicy) {
    if (!this.#flows.has(flowId)) {
      this.#flows.set(flowId, { flowId, quantum, capBytes, dropPolicy, deficit: 0, pkts: [] });
    } else {
      const f = this.#flows.get(flowId);
      f.quantum = quantum;
      f.capBytes = capBytes;
      f.dropPolicy = dropPolicy;
    }
  }
  getFlow(flowId) {
    const f = this.#flows.get(flowId);
    return f ? { ...f, pkts: f.pkts.map(p => ({ ...p })) } : null;
  }
  setFlowState(flowId, deficit, pkts, droppedCount = 0) {
    const f = this.#flows.get(flowId);
    if (!f) throw new Error('Missing flow ' + flowId);
    f.deficit = deficit;
    f.pkts = pkts.map(p => ({ ...p }));
    this.#drops += droppedCount;
  }
  flowIds() {
    return [...this.#flows.keys()].sort();
  }
  dropCount() {
    return this.#drops;
  }
}
globalThis.FlowQueueBank = FlowQueueBank;
`.trim();

const HOST_BITEMPORAL = `
class SpanHistoryStore {
  #rows = [];

  appendRow(row) {
    this.#rows.push({ ...row });
  }
  retireRow(rowId, retiredTx) {
    const r = this.#rows.find(x => x.rowId === rowId);
    if (!r || r.retiredTx !== null) throw new Error('Bad retire ' + rowId);
    r.retiredTx = retiredTx;
  }
  rowsForKey(key) {
    return this.#rows.filter(r => r.key === key).map(r => ({ ...r }));
  }
  totalRowCount() {
    return this.#rows.length;
  }
}
globalThis.SpanHistoryStore = SpanHistoryStore;
`.trim();

const HOST_VCG = `
class AuctionBidBook {
  #bids = new Map();

  submitBid(bid) {
    this.#bids.set(bid.id, { ...bid, items: [...bid.items], canceled: false });
  }
  cancelBid(id) {
    const b = this.#bids.get(id);
    if (!b || b.canceled) return false;
    b.canceled = true;
    return true;
  }
  activeBidsAt(nowSec) {
    return [...this.#bids.values()]
      .filter(b => !b.canceled && b.expiresMs > nowSec * 1000)
      .map(b => ({ ...b, items: [...b.items] }));
  }
}
globalThis.AuctionBidBook = AuctionBidBook;
`.trim();

const HOST_SEMVER = `
class RegistryCatalog {
  #releases = [];

  publish(pkg, ver, deps, conflicts) {
    this.#releases.push({
      pkg,
      ver,
      yanked: false,
      deps: structuredClone(deps || []),
      conflicts: structuredClone(conflicts || []),
    });
  }
  setYanked(pkg, ver, yanked) {
    const r = this.#releases.find(x => x.pkg === pkg && x.ver === ver);
    if (!r) return false;
    r.yanked = Boolean(yanked);
    return true;
  }
  releasesOf(pkg) {
    return this.#releases.filter(x => x.pkg === pkg).map(x => structuredClone(x));
  }
}
globalThis.RegistryCatalog = RegistryCatalog;
`.trim();

const HOST_QUOTA = `
class UsageEventStore {
  #records = [];
  #burstUsed = 0;

  appendUsage(rec) {
    this.#records.push({ ...rec });
  }
  updateStandardUsed(reqId, newStdTokens) {
    const r = this.#records.find(x => x.reqId === reqId);
    if (!r) return false;
    r.stdTokens = newStdTokens;
    return true;
  }
  getRecord(reqId) {
    const r = this.#records.find(x => x.reqId === reqId);
    return r ? { ...r } : null;
  }
  queryClosedMs(loMs, hiMs) {
    return this.#records.filter(r => r.tsMs >= loMs && r.tsMs <= hiMs).map(r => ({ ...r }));
  }
  addBurstConsumed(n) {
    this.#burstUsed += n;
  }
  totalBurstConsumed() {
    return this.#burstUsed;
  }
}
globalThis.UsageEventStore = UsageEventStore;
`.trim();

// ---------------------------------------------------------------------------
// Prompt builders for the 3 arms of Study 1
// ---------------------------------------------------------------------------

export function buildDraftPrompt(taskObj) {
  return `${taskObj.spec}

Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (do NOT redeclare the host class, no external packages, no TypeScript syntax). Return plain JSON-serializable values (no BigInts in the returned object).
- Define top-level \`function solve(input)\` and return ONLY a single fenced \`\`\`js ... \`\`\` block (no prose outside the code block).`;
}

export function buildCodeJudgePrompt(taskObj, codeA, codeB) {
  return `You are reviewing two candidate JavaScript implementations (\`Draft_1\` and \`Draft_2\`) against the specification below. Inspect both drafts line-by-line for subtle boundary, tie-break, unit, rollback, or invariant bugs, and output the best complete \`function solve(input)\` implementation (selecting the correct draft or fixing any defects you spot).

### Specification
${taskObj.spec}

### Draft_1
\`\`\`js
${codeA || '// (missing)'}
\`\`\`

### Draft_2
\`\`\`js
${codeB || '// (missing)'}
\`\`\`

Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (do NOT redeclare the host class, no external packages, no TypeScript syntax). Return plain JSON-serializable values.
- Define top-level \`function solve(input)\` and return ONLY a single fenced \`\`\`js ... \`\`\` block (no prose outside the code block).`;
}

// ---------------------------------------------------------------------------
// 10 Strictly Disjoint Trial Tasks
// ---------------------------------------------------------------------------

export const TASKS = {
  'numa-gang-reservations': {
    id: 'numa-gang-reservations',
    hostCode: HOST_NUMA,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`NumaCluster\` (do NOT redeclare \`NumaCluster\`):

\`\`\`js
${HOST_NUMA}
\`\`\`

Schedule multi-core gang jobs across NUMA sockets with cross-socket QPI memory overhead and atomic priority preemption.
\`input\`: \`{ sockets: [{ cores, memGb }, ...], qpiOverheadGb, ops }\` (\`1 <= sockets.length <= 4\`, \`qpiOverheadGb >= 0\`).
Instantiate \`const cluster = new NumaCluster(input.sockets)\`.
Placement rule for a job needing \`{ totalCores, baseMemGb }\` (\`totalCores >= 1, baseMemGb >= 1\`):
- Search all valid assignments of positive integer core counts across a non-empty subset \`U\` of sockets summing to \`totalCores\`.
- **Single-socket** (\`|U| === 1\`, socket \`s\`): requires \`totalCores\` cores and \`baseMemGb\` memory on socket \`s\`.
- **Multi-socket** (\`|U| >= 2\`): if \`totalCores\` is split across \`|U|\` sockets with \`c_s >= 1\` cores on each \`s in U\`, each used socket \`s in U\` must hold \`ceil((baseMemGb * c_s) / totalCores) + qpiOverheadGb\` memory!
- Among all feasible socket assignments given currently free socket capacities:
  1. Prefer **smallest \`|U|\`** (fewest sockets spanned; single-socket always beats multi-socket).
  2. Tie-break by **largest minimum post-placement free cores** (\`min_{s in U} (freeCores_s - c_s)\`).
  3. Tie-break by **smallest total memory consumed across \`U\`**, then **lexicographically smallest \`(socketIndex, coresOnSocket)\` tuple list** (ordered by \`socketIndex\` ascending).

Operations in \`ops\`:
1. \`{ type: "SCHEDULE", jobId, totalCores, baseMemGb, tier, allowPreempt }\`:
   - Reject (\`"REJECTED"\`, zero \`removeJob\` calls!) if \`cluster.hasEverSeen(jobId)\` is true.
   - If feasible immediately under current free capacities, place using optimal assignment above (\`"PLACED"\`).
   - Else if \`allowPreempt === true\`: iteratively evict one unpinned active job with \`victim.tier < tier\` at a time — choosing **lowest \`victim.tier\`**, then **largest total cores held by \`victim\`**, then **ascending UTF-16 \`victim.jobId\`** — stopping **as soon as** the incoming job becomes placeable (at least one feasible assignment exists!). If after evicting a prefix of eligible victims the job becomes placeable, commit ONLY that prefix via \`cluster.removeJob(vid, true)\` and place \`jobId\` using the optimal assignment on the resulting free capacities (\`"PREEMPTED"\`); if even evicting ALL eligible unpinned \`< tier\` jobs still leaves no feasible assignment, reject atomically (\`"REJECTED"\` with **zero** \`cluster.removeJob\` calls!).
   - Else record \`"REJECTED"\`.
2. \`{ type: "PIN", jobId, pinned }\`: calls \`cluster.setPinned(jobId, pinned)\` -> \`"OK"\` if true else \`"MISS"\`.
3. \`{ type: "RELEASE", jobId }\`: calls \`cluster.removeJob(jobId, false)\` -> \`"OK"\` if true else \`"MISS"\`.

Return \`{ results, preemptions: cluster.preemptCount(), sockets: cluster.socketSnapshot().map(s => ({ socket: s.socket, usedCores: s.usedCores, usedMemGb: s.usedMemGb })) }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 9));
        const nSocks = 2 + (i % 2);
        const sockets = Array.from({ length: nSocks }, () => ({
          cores: 3 + Math.floor(rng() * 4),
          memGb: 8 + Math.floor(rng() * 10),
        }));
        const ops = [];
        const ids = [];
        for (let s = 1; s <= nOps; s++) {
          const p = rng();
          if (ids.length === 0 || p < 0.62) {
            const jobId = (rng() < 0.12 && ids.length ? ids[0] : (s % 2 ? `J${s}` : `j${s}`));
            ids.push(jobId);
            ops.push({
              type: 'SCHEDULE',
              jobId,
              totalCores: 1 + Math.floor(rng() * 6),
              baseMemGb: 2 + Math.floor(rng() * 9),
              tier: 1 + Math.floor(rng() * 4),
              allowPreempt: rng() < 0.65,
            });
          } else if (p < 0.82) {
            ops.push({ type: 'PIN', jobId: ids[Math.floor(rng() * ids.length)], pinned: rng() < 0.7 });
          } else {
            ops.push({ type: 'RELEASE', jobId: ids[Math.floor(rng() * ids.length)] });
          }
        }
        out.push({ sockets, qpiOverheadGb: 1 + (i % 3), ops });
      }
      return out;
    },
    oracle(input) {
      const NumaCluster = evalHostClass(HOST_NUMA, 'NumaCluster');
      const cluster = new NumaCluster(input.sockets);
      const qpi = input.qpiOverheadGb;

      function bestPlacement(snap, totalCores, baseMemGb) {
        const n = snap.length;
        let best = null;

        function better(cand, cur) {
          if (!cur) return true;
          if (cand.k !== cur.k) return cand.k < cur.k;
          if (cand.minSlack !== cur.minSlack) return cand.minSlack > cur.minSlack;
          if (cand.totMem !== cur.totMem) return cand.totMem < cur.totMem;
          for (let i = 0; i < cand.slices.length; i++) {
            if (cand.slices[i].socket !== cur.slices[i].socket) return cand.slices[i].socket < cur.slices[i].socket;
            if (cand.slices[i].cores !== cur.slices[i].cores) return cand.slices[i].cores < cur.slices[i].cores;
          }
          return false;
        }

        const chosen = [];
        function dfs(idx, remCores) {
          if (idx === n) {
            if (remCores !== 0 || chosen.length === 0) return;
            const multi = chosen.length >= 2;
            const slices = [];
            let minSlack = Infinity;
            let totMem = 0;
            for (const [sIdx, c] of chosen) {
              const s = snap[sIdx];
              const freeC = s.capCores - s.usedCores;
              const freeM = s.capMemGb - s.usedMemGb;
              const mem = multi ? (Math.ceil((baseMemGb * c) / totalCores) + qpi) : baseMemGb;
              if (c > freeC || mem > freeM) return;
              if (freeC - c < minSlack) minSlack = freeC - c;
              totMem += mem;
              slices.push({ socket: sIdx, cores: c, memGb: mem });
            }
            const cand = { k: slices.length, minSlack, totMem, slices };
            if (better(cand, best)) best = cand;
            return;
          }
          const freeC = snap[idx].capCores - snap[idx].usedCores;
          const maxHere = Math.min(remCores, freeC);
          // Option 0: skip socket idx
          dfs(idx + 1, remCores);
          for (let c = 1; c <= maxHere; c++) {
            chosen.push([idx, c]);
            dfs(idx + 1, remCores - c);
            chosen.pop();
          }
        }
        dfs(0, totalCores);
        return best ? best.slices : null;
      }

      const results = [];
      for (const op of input.ops) {
        if (op.type === 'SCHEDULE') {
          if (cluster.hasEverSeen(op.jobId)) {
            results.push('REJECTED');
            continue;
          }
          let slices = bestPlacement(cluster.socketSnapshot(), op.totalCores, op.baseMemGb);
          if (slices) {
            cluster.placeJob(op.jobId, op.tier, slices);
            results.push('PLACED');
            continue;
          }
          if (!op.allowPreempt) {
            results.push('REJECTED');
            continue;
          }
          const cands = cluster.activeJobs()
            .filter(j => !j.pinned && j.tier < op.tier)
            .map(j => ({
              ...j,
              totCores: j.slices.reduce((s, x) => s + x.cores, 0),
            }))
            .sort((a, b) => (a.tier - b.tier) || (b.totCores - a.totCores) || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));

          const simSnap = cluster.socketSnapshot();
          const victims = [];
          let found = null;
          for (const v of cands) {
            victims.push(v.jobId);
            for (const sl of v.slices) {
              simSnap[sl.socket].usedCores -= sl.cores;
              simSnap[sl.socket].usedMemGb -= sl.memGb;
            }
            found = bestPlacement(simSnap, op.totalCores, op.baseMemGb);
            if (found) break;
          }
          if (!found) {
            results.push('REJECTED');
          } else {
            for (const vid of victims) cluster.removeJob(vid, true);
            cluster.placeJob(op.jobId, op.tier, found);
            results.push('PREEMPTED');
          }
        } else if (op.type === 'PIN') {
          results.push(cluster.setPinned(op.jobId, op.pinned) ? 'OK' : 'MISS');
        } else if (op.type === 'RELEASE') {
          results.push(cluster.removeJob(op.jobId, false) ? 'OK' : 'MISS');
        }
      }

      return {
        results,
        preemptions: cluster.preemptCount(),
        sockets: cluster.socketSnapshot().map(s => ({
          socket: s.socket,
          usedCores: s.usedCores,
          usedMemGb: s.usedMemGb,
        })),
      };
    },
    buildTests() {
      const tests = [
        {
          sockets: [{ cores: 4, memGb: 10 }, { cores: 4, memGb: 10 }],
          qpiOverheadGb: 3,
          ops: [
            { type: 'SCHEDULE', jobId: 'a', totalCores: 3, baseMemGb: 6, tier: 1, allowPreempt: false },
            { type: 'SCHEDULE', jobId: 'b', totalCores: 3, baseMemGb: 6, tier: 1, allowPreempt: false },
            // Needs 4 cores, 9 memGb: single socket unavailable; spanning 2+2 needs ceil(9*2/4)+3=8 mem per socket, only 4+4 free -> preempts 'a' (UTF-16 'a' < 'b') to fit on single socket 0!
            { type: 'SCHEDULE', jobId: 'hi', totalCores: 4, baseMemGb: 9, tier: 3, allowPreempt: true },
            { type: 'PIN', jobId: 'b', pinned: true },
            // Cannot preempt pinned 'b' and tier 3 'hi' not < 3 -> REJECTED with 0 extra preemptions!
            { type: 'SCHEDULE', jobId: 'fail', totalCores: 4, baseMemGb: 9, tier: 3, allowPreempt: true },
          ],
        },
        ...this.sampleInputs(900101, 200).slice(170, 200),
      ];
      return tests;
    },
  },

  'amm-concentrated-ticks': {
    id: 'amm-concentrated-ticks',
    hostCode: HOST_AMM,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`TickPoolBook\` (do NOT redeclare \`TickPoolBook\`):

\`\`\`js
${HOST_AMM}
\`\`\`

Simulate a discrete-tick concentrated-liquidity pool distributing swap fees across half-open LP tick intervals \`[tickLo, tickHi)\`.
\`input\`: \`{ startTick, feeBps, ops }\` (integer \`startTick\`, \`0 <= feeBps <= 1000\`).
Instantiate \`const book = new TickPoolBook()\`, with current integer \`curTick = input.startTick\`.
Operations in \`ops\`:
1. \`{ type: "MINT", id, tickLo, tickHi, liquidity }\`:
   - Rejected (\`"REJECTED"\`) if \`tickHi <= tickLo\`, \`liquidity <= 0\`, or \`id\` was ever opened before (even if later burned). Otherwise opens \`id\` on half-open \`[tickLo, tickHi)\` (\`"OK"\`).
2. \`{ type: "BURN", id }\`:
   - Closes active position \`id\`; if active, records \`"BURNED:" + closed.feesCents\`, else \`"MISS"\`.
3. \`{ type: "SWAP", targetTick, maxVolumeCents }\` (\`maxVolumeCents >= 1\`):
   - Moves \`curTick\` one unit tick step at a time toward \`targetTick\` while \`curTick !== targetTick\` and \`remVolume > 0\`:
     - Stepping **up** (\`targetTick > curTick\`) crosses unit interval \`[curTick, curTick + 1)\` (active positions covering \`t = curTick\`, i.e. \`p.tickLo <= curTick && curTick < p.tickHi\`), advancing \`curTick += 1\` if crossed.
     - Stepping **down** (\`targetTick < curTick\`) crosses unit interval \`[curTick - 1, curTick)\` (active positions covering \`t = curTick - 1\`, i.e. \`p.tickLo <= curTick - 1 && curTick - 1 < p.tickHi\`), advancing \`curTick -= 1\` if crossed.
     - If **zero** active positions cover that unit interval, the swap halts immediately at \`curTick\`!
     - Otherwise let \`L = sum(p.liquidity)\` over active positions covering that unit interval. Crossing the full unit tick costs \`L\` volume cents; actual volume traded on this unit interval is \`used = Math.min(remVolume, L)\`, deducting \`remVolume -= used\`.
     - Total fee for this step is \`stepFee = roundHalfEven((used * feeBps) / 10000)\`. Distribute \`stepFee\` across those covering active positions in **ascending UTF-16 \`id\`** order using sequential residual conservation (\`share = roundHalfEven((remFee * p.liquidity) / remLiq)\`, calling \`book.creditFee(p.id, share)\` whenever \`share > 0\`, then \`remFee -= share, remLiq -= p.liquidity\`).
     - **Partial step rule**: \`curTick\` advances to the next integer tick ONLY when the full unit capacity \`used === L\` was consumed! If \`used < L\` (partial exhaustion of \`remVolume\`), fees for \`used\` are still credited on that unit interval, \`remVolume\` becomes \`0\`, and \`curTick\` stays at its uncrossed integer value!
   - Records \`"AT:" + curTick + ":SPENT:" + (maxVolumeCents - remVolume)\`.

Return \`{ log, finalTick: curTick, feeCreditCalls: book.feeCreditCalls(), openPositions: book.allActive().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(p => ({ id: p.id, feesCents: p.feesCents })) }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 9));
        const ops = [];
        const ids = [];
        for (let s = 1; s <= nOps; s++) {
          const p = rng();
          if (ids.length === 0 || p < 0.48) {
            const id = (s % 2 === 0 ? 'lp_' : 'LP_') + s;
            ids.push(id);
            const lo = -3 + Math.floor(rng() * 6);
            ops.push({ type: 'MINT', id, tickLo: lo, tickHi: lo + 1 + Math.floor(rng() * 4), liquidity: 40 + Math.floor(rng() * 120) });
          } else if (p < 0.82) {
            ops.push({ type: 'SWAP', targetTick: -4 + Math.floor(rng() * 9), maxVolumeCents: 30 + Math.floor(rng() * 260) });
          } else {
            ops.push({ type: 'BURN', id: ids[Math.floor(rng() * ids.length)] });
          }
        }
        out.push({ startTick: 0, feeBps: 300, ops });
      }
      return out;
    },
    oracle(input) {
      const TickPoolBook = evalHostClass(HOST_AMM, 'TickPoolBook');
      const book = new TickPoolBook();
      let curTick = input.startTick;
      const feeBps = BigInt(input.feeBps);
      const cmpId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const log = [];

      for (const op of input.ops) {
        if (op.type === 'MINT') {
          if (op.tickHi <= op.tickLo || op.liquidity <= 0 || !book.openPosition(op.id, op.tickLo, op.tickHi, op.liquidity)) {
            log.push('REJECTED');
          } else {
            log.push('OK');
          }
        } else if (op.type === 'BURN') {
          const closed = book.closePosition(op.id);
          log.push(closed ? `BURNED:${closed.feesCents}` : 'MISS');
        } else if (op.type === 'SWAP') {
          let rem = op.maxVolumeCents;
          while (curTick !== op.targetTick && rem > 0) {
            const up = op.targetTick > curTick;
            const unitLo = up ? curTick : curTick - 1;
            // Notice activeOverlappingClosed is inclusive on endpoints, so filter strictly half-open [tickLo, tickHi) covering [unitLo, unitLo+1)!
            const cands = book.activeOverlappingClosed(unitLo, unitLo + 1)
              .filter(p => p.tickLo <= unitLo && unitLo < p.tickHi)
              .sort(cmpId);
            if (!cands.length) break;
            const L = cands.reduce((s, p) => s + p.liquidity, 0);
            const used = Math.min(rem, L);
            rem -= used;
            let remFee = roundHalfEvenBig(BigInt(used) * feeBps, 10000n);
            let remLiq = L;
            for (const p of cands) {
              if (remFee <= 0) break;
              const share = roundHalfEvenBig(BigInt(remFee) * BigInt(p.liquidity), BigInt(remLiq));
              remFee -= share;
              remLiq -= p.liquidity;
              if (share > 0) book.creditFee(p.id, share);
            }
            if (used === L) {
              curTick = up ? curTick + 1 : curTick - 1;
            } else {
              break;
            }
          }
          log.push(`AT:${curTick}:SPENT:${op.maxVolumeCents - rem}`);
        }
      }

      return {
        log,
        finalTick: curTick,
        feeCreditCalls: book.feeCreditCalls(),
        openPositions: book.allActive().sort(cmpId).map(p => ({ id: p.id, feesCents: p.feesCents })),
      };
    },
    buildTests() {
      return [
        {
          startTick: 0,
          feeBps: 500,
          ops: [
            { type: 'MINT', id: 'B', tickLo: -2, tickHi: 0, liquidity: 100 },
            { type: 'MINT', id: 'A', tickLo: 0, tickHi: 2, liquidity: 100 },
            // activeOverlappingClosed(0, 1) returns BOTH B (tickHi===0 >= 0!) and A! Must filter half-open [tickLo, tickHi) so B does NOT earn fees on [0, 1)!
            { type: 'SWAP', targetTick: 2, maxVolumeCents: 150 }, // crosses [0,1) fully (curTick->1) and partial 50 on [1,2) (curTick stays 1!)
            { type: 'SWAP', targetTick: -1, maxVolumeCents: 100 }, // crosses [0,1) down (curTick->0), stops before [-1,0) since rem=0
          ],
        },
        ...this.sampleInputs(900202, 200).slice(170, 200),
      ];
    },
  },

  'dag-reactive-spreadsheet': {
    id: 'dag-reactive-spreadsheet',
    hostCode: HOST_SHEET,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`FormulaSheet\` (do NOT redeclare \`FormulaSheet\`):

\`\`\`js
${HOST_SHEET}
\`\`\`

Evaluate a transactional reactive formula DAG with lazy conditional short-circuiting and selective memoization invalidation.
\`input\`: \`{ ops }\`. Instantiate \`const sheet = new FormulaSheet()\`.
Cell expression shapes (\`arg\` in binary/ternary ops may be either an integer number literal OR a cell-name string like \`"A1"\`; referencing an undefined cell evaluates to \`0\`):
- \`{ op: "LIT", val }\` (integer \`val\`)
- \`{ op: "ADD", a, b }\`, \`{ op: "SUB", a, b }\`, \`{ op: "MUL", a, b }\`
- \`{ op: "DIV_FLOOR", a, b }\`: mathematical floor division \`Math.floor(va / vb)\` toward \`-Infinity\` (e.g. \`-7 / 2 -> -4\`); **faults if \`vb === 0\`**!
- \`{ op: "IF_POS", cond, pos, neg }\`: **lazy short-circuiting**! Evaluates \`cond\` first: if \`vCond > 0\`, evaluates ONLY \`pos\` (even if \`neg\` would divide by zero!); otherwise (\`vCond <= 0\`) evaluates ONLY \`neg\` (even if \`pos\` would divide by zero!).
Note on static cycle check vs dynamic evaluation:
- Static dependency graph includes ALL cell strings appearing in \`a, b, cond, pos, neg\` of defined cells (so a cycle through even an unselected \`IF_POS\` branch IS a static cycle and forbidden!).

Operations in \`ops\`:
1. \`{ type: "SET_BATCH", updates: [{ cell, expr }, ...] }\` (if a cell appears multiple times in \`updates\`, last entry wins):
   - Tentatively apply \`updates\` on top of current definitions:
     - Reject the entire batch atomically (\`"CYCLE"\`, making **zero** \`sheet.commitDef\` or \`sheet.invalidateCache\` calls!) if the static dependency graph has any cycle (including self-dependency).
     - Tentatively evaluate every defined cell in the sheet under the proposed definitions: if **any** defined cell encounters division by zero on an actually executed \`DIV_FLOOR\` branch, reject the entire batch atomically (\`"DIV_ZERO"\`, zero \`commitDef\` or \`invalidateCache\` calls!).
   - If valid:
     - Let \`changed\` be the set of cells in \`updates\` whose new \`expr\` is not deep-equal to \`sheet.getDef(cell)\`.
     - Call \`sheet.commitDef(cell, expr)\` ONLY for cells in \`changed\` (in ascending UTF-16 \`cell\` order).
     - Call \`sheet.invalidateCache(c)\` for every cell \`c\` in \`changed\` AND every cell transitively depending (statically) on any cell in \`changed\` (leave unrelated cached cells untouched!).
     - Record \`"OK"\`.
2. \`{ type: "EVAL", cell }\`:
   - Evaluates \`cell\` (returning \`0\` if undefined), memoizing any newly computed defined cells via \`sheet.writeCache(c, val)\` whenever \`sheet.readCache(c) === null\`, and records \`val\`.

Return \`{ outputs, stats: sheet.stats(), snapshot }\` where \`snapshot\` maps every defined cell in \`sheet.allCells()\` to its final evaluated integer value.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const cells = ['A1', 'B1', 'C1', 'D1', 'E1'];
      const randArg = () => (rng() < 0.55 ? cells[Math.floor(rng() * cells.length)] : (-3 + Math.floor(rng() * 7)));
      const randExpr = () => {
        const p = rng();
        if (p < 0.25) return { op: 'LIT', val: -4 + Math.floor(rng() * 9) };
        if (p < 0.45) return { op: 'ADD', a: randArg(), b: randArg() };
        if (p < 0.60) return { op: 'SUB', a: randArg(), b: randArg() };
        if (p < 0.78) return { op: 'DIV_FLOOR', a: randArg(), b: randArg() };
        return { op: 'IF_POS', cond: randArg(), pos: randArg(), neg: randArg() };
      };
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 9));
        const ops = [];
        for (let s = 0; s < nOps; s++) {
          if (s === 0 || rng() < 0.62) {
            const k = 1 + Math.floor(rng() * 3);
            const updates = [];
            for (let u = 0; u < k; u++) updates.push({ cell: cells[Math.floor(rng() * cells.length)], expr: randExpr() });
            ops.push({ type: 'SET_BATCH', updates });
          } else {
            ops.push({ type: 'EVAL', cell: cells[Math.floor(rng() * cells.length)] });
          }
        }
        out.push({ ops });
      }
      return out;
    },
    oracle(input) {
      const FormulaSheet = evalHostClass(HOST_SHEET, 'FormulaSheet');
      const sheet = new FormulaSheet();

      const refsOf = (expr) => {
        if (!expr || expr.op === 'LIT') return [];
        const keys = expr.op === 'IF_POS' ? ['cond', 'pos', 'neg'] : ['a', 'b'];
        return keys.map(k => expr[k]).filter(v => typeof v === 'string');
      };

      const hasCycle = (defsMap) => {
        const state = new Map(); // 0/undef, 1 visiting, 2 done
        const visit = (c) => {
          const st = state.get(c) || 0;
          if (st === 1) return true;
          if (st === 2) return false;
          state.set(c, 1);
          const ex = defsMap.get(c);
          if (ex) {
            for (const dep of refsOf(ex)) {
              if (visit(dep)) return true;
            }
          }
          state.set(c, 2);
          return false;
        };
        for (const c of defsMap.keys()) {
          if (visit(c)) return true;
        }
        return false;
      };

      const evalPure = (defsMap, cell, memo = new Map()) => {
        if (typeof cell === 'number') return cell;
        if (!defsMap.has(cell)) return 0;
        if (memo.has(cell)) return memo.get(cell);
        const ex = defsMap.get(cell);
        let v;
        if (ex.op === 'LIT') v = ex.val;
        else if (ex.op === 'ADD') v = evalPure(defsMap, ex.a, memo) + evalPure(defsMap, ex.b, memo);
        else if (ex.op === 'SUB') v = evalPure(defsMap, ex.a, memo) - evalPure(defsMap, ex.b, memo);
        else if (ex.op === 'MUL') v = evalPure(defsMap, ex.a, memo) * evalPure(defsMap, ex.b, memo);
        else if (ex.op === 'DIV_FLOOR') {
          const va = evalPure(defsMap, ex.a, memo);
          const vb = evalPure(defsMap, ex.b, memo);
          if (vb === 0) throw new Error('DIV_ZERO');
          v = Math.floor(va / vb);
        } else if (ex.op === 'IF_POS') {
          const vc = evalPure(defsMap, ex.cond, memo);
          v = vc > 0 ? evalPure(defsMap, ex.pos, memo) : evalPure(defsMap, ex.neg, memo);
        }
        v = v || 0; // normalize -0 to 0
        memo.set(cell, v);
        return v;
      };

      const evalWithSheetCache = (arg) => {
        if (typeof arg === 'number') return arg;
        const ex = sheet.getDef(arg);
        if (!ex) return 0;
        const cached = sheet.readCache(arg);
        if (cached !== null) return cached;
        let v;
        if (ex.op === 'LIT') v = ex.val;
        else if (ex.op === 'ADD') v = evalWithSheetCache(ex.a) + evalWithSheetCache(ex.b);
        else if (ex.op === 'SUB') v = evalWithSheetCache(ex.a) - evalWithSheetCache(ex.b);
        else if (ex.op === 'MUL') v = evalWithSheetCache(ex.a) * evalWithSheetCache(ex.b);
        else if (ex.op === 'DIV_FLOOR') {
          const va = evalWithSheetCache(ex.a);
          const vb = evalWithSheetCache(ex.b);
          v = Math.floor(va / vb);
        } else if (ex.op === 'IF_POS') {
          const vc = evalWithSheetCache(ex.cond);
          v = vc > 0 ? evalWithSheetCache(ex.pos) : evalWithSheetCache(ex.neg);
        }
        v = v || 0;
        sheet.writeCache(arg, v);
        return v;
      };

      const outputs = [];
      for (const op of input.ops) {
        if (op.type === 'SET_BATCH') {
          const dedup = new Map();
          for (const u of op.updates) dedup.set(u.cell, u.expr);
          const proposed = new Map();
          for (const c of sheet.allCells()) proposed.set(c, sheet.getDef(c));
          for (const [c, ex] of dedup.entries()) proposed.set(c, ex);

          if (hasCycle(proposed)) {
            outputs.push('CYCLE');
            continue;
          }
          let divErr = false;
          const memo = new Map();
          for (const c of proposed.keys()) {
            try {
              evalPure(proposed, c, memo);
            } catch {
              divErr = true;
              break;
            }
          }
          if (divErr) {
            outputs.push('DIV_ZERO');
            continue;
          }

          const changed = [];
          for (const [c, ex] of dedup.entries()) {
            const prev = sheet.getDef(c);
            if (JSON.stringify(prev) !== JSON.stringify(ex)) changed.push(c);
          }
          changed.sort();
          for (const c of changed) sheet.commitDef(c, dedup.get(c));

          // Build reverse static dependency map across current definitions
          const rev = new Map();
          for (const c of sheet.allCells()) {
            for (const dep of refsOf(sheet.getDef(c))) {
              if (!rev.has(dep)) rev.set(dep, []);
              rev.get(dep).push(c);
            }
          }
          const dirty = new Set(changed);
          const q = [...changed];
          while (q.length) {
            const cur = q.shift();
            for (const nxt of rev.get(cur) || []) {
              if (!dirty.has(nxt)) {
                dirty.add(nxt);
                q.push(nxt);
              }
            }
          }
          for (const c of [...dirty].sort()) sheet.invalidateCache(c);
          outputs.push('OK');
        } else if (op.type === 'EVAL') {
          outputs.push(evalWithSheetCache(op.cell));
        }
      }

      const snapshot = {};
      for (const c of sheet.allCells()) snapshot[c] = evalWithSheetCache(c);
      return { outputs, stats: sheet.stats(), snapshot };
    },
    buildTests() {
      return [
        {
          ops: [
            // B1 = -7 // 2 = -4 (Euclidean floor!), C1 = 10 // 0 (would div-zero if standalone, so test inside IF_POS via literal/cell!)
            {
              type: 'SET_BATCH',
              updates: [
                { cell: 'A1', expr: { op: 'LIT', val: 1 } },
                { cell: 'B1', expr: { op: 'DIV_FLOOR', a: -7, b: 2 } },
                { cell: 'D1', expr: { op: 'LIT', val: 0 } },
                { cell: 'E1', expr: { op: 'IF_POS', cond: 'A1', pos: 'B1', neg: 'Z_UNDEF' } },
              ],
            },
            { type: 'EVAL', cell: 'E1' },
            // Cycle inside unevaluated branch STILL rejected statically!
            {
              type: 'SET_BATCH',
              updates: [{ cell: 'Z_UNDEF', expr: { op: 'ADD', a: 'E1', b: 1 } }],
            },
            { type: 'EVAL', cell: 'E1' }, // still cached, 0 extra invalidations!
          ],
        },
        ...this.sampleInputs(900303, 200).slice(170, 200),
      ];
    },
  },

  'margin-cross-liquidation': {
    id: 'margin-cross-liquidation',
    hostCode: HOST_MARGIN,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`MarginAccount\` (do NOT redeclare \`MarginAccount\`):

\`\`\`js
${HOST_MARGIN}
\`\`\`

Simulate a multi-asset cross-margin collateral and automatic partial forced-liquidation engine in exact integer cents (\`roundHalfEven\`).
\`input\`: \`{ initialCashCents, liqPenaltyBps, assets: [{ symbol, priceCents, haircutBps, maintBps }, ...], ops }\`.
Instantiate \`const acct = new MarginAccount()\`, call \`acct.initAsset(...)\` for each asset, and \`acct.setCash(initialCashCents)\`.

Account valuation formulas at current prices & quantities (\`q = acct.qty(s), p = acct.price(s)\`):
- **Adjusted Collateral (\`adjCollateral\`)**: \`acct.cash()\` (which may be negative!) PLUS for every long position (\`q > 0\`), \`roundHalfEven((q * p * (10000 - haircutBps)) / 10000)\`.
- **Maintenance Liability (\`maintLiab\`)**: sum over every short position (\`q < 0\`) of \`roundHalfEven((Math.abs(q) * p * (10000 + maintBps)) / 10000)\`.
- The account is **healthy** iff \`adjCollateral >= maintLiab\`.

Operations in \`ops\`:
1. \`{ type: "TRADE", symbol, deltaQty, feeCents }\` (nonzero integer \`deltaQty\`, \`feeCents >= 0\`):
   - Buying (\`deltaQty > 0\`) changes cash by \`-(deltaQty * price) - feeCents\`; selling/shorting (\`deltaQty < 0\`) changes cash by \`+(Math.abs(deltaQty) * price) - feeCents\`.
   - Reject (\`"REJECTED"\`, leaving \`acct\` unchanged!) if applying the trade would leave the account **unhealthy** (\`adjCollateral < maintLiab\`). Otherwise apply to \`acct\` (\`setCash\`, \`setQty(symbol, oldQty + deltaQty, false)\`) and record \`"OK"\`.
2. \`{ type: "WITHDRAW", cents }\` (\`cents >= 1\`):
   - Reject (\`"REJECTED"\`) if \`acct.cash() < cents\` OR deducting \`cents\` leaves \`adjCollateral < maintLiab\`; else update cash and record \`"OK"\`.
3. \`{ type: "MARK_PRICE", symbol, priceCents }\` (\`priceCents >= 1\`):
   - Updates \`acct.setPrice(symbol, priceCents)\`.
   - While \`adjCollateral < maintLiab\` AND at least one short position (\`q < 0\`) exists:
     - Select the short asset with **largest individual short maintenance liability** \`roundHalfEven((|q| * p * (10000 + maintBps)) / 10000)\`, tie-breaking by **ascending UTF-16 \`symbol\`**.
     - Buy back **1 unit** of that short asset in a single liquidation step: \`acct.setQty(sym, q + 1, true)\` and deduct \`p + roundHalfEven((p * liqPenaltyBps) / 10000)\` from \`acct.cash()\`!
     - Repeat unit-by-unit (re-evaluating \`adjCollateral\`, \`maintLiab\`, and largest-liability short asset each step!) until \`adjCollateral >= maintLiab\` or all short positions reach \`0\`.
   - Record \`"HEALTHY"\` if no liquidation steps ran on this \`MARK_PRICE\`, else \`"LIQUIDATED"\`.

Return \`{ statuses, cashCents: acct.cash(), liqSteps: acct.liqCount(), positions: acct.symbols().map(s => ({ symbol: s, qty: acct.qty(s) })) }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 9));
        const assets = [
          { symbol: 'BTC', priceCents: 200, haircutBps: 1000, maintBps: 1500 },
          { symbol: 'ETH', priceCents: 100, haircutBps: 1500, maintBps: 2000 },
        ];
        const ops = [];
        for (let s = 0; s < nOps; s++) {
          const p = rng();
          const sym = rng() < 0.5 ? 'BTC' : 'ETH';
          if (s === 0 || p < 0.46) {
            let dq = -5 + Math.floor(rng() * 11);
            if (dq === 0) dq = -2;
            ops.push({ type: 'TRADE', symbol: sym, deltaQty: dq, feeCents: Math.floor(rng() * 6) });
          } else if (p < 0.82) {
            ops.push({ type: 'MARK_PRICE', symbol: sym, priceCents: 50 + Math.floor(rng() * 260) });
          } else {
            ops.push({ type: 'WITHDRAW', cents: 40 + Math.floor(rng() * 250) });
          }
        }
        out.push({ initialCashCents: 600, liqPenaltyBps: 400, assets, ops });
      }
      return out;
    },
    oracle(input) {
      const MarginAccount = evalHostClass(HOST_MARGIN, 'MarginAccount');
      const acct = new MarginAccount();
      for (const a of input.assets) acct.initAsset(a.symbol, a.priceCents, a.haircutBps, a.maintBps);
      acct.setCash(input.initialCashCents);
      const penBps = BigInt(input.liqPenaltyBps);

      const metrics = (cashOverride = acct.cash(), symOverride = null, qtyOverride = 0) => {
        let coll = cashOverride;
        let liab = 0;
        for (const s of acct.symbols()) {
          const q = s === symOverride ? qtyOverride : acct.qty(s);
          const p = BigInt(acct.price(s));
          const sp = acct.spec(s);
          if (q > 0) {
            coll += roundHalfEvenBig(BigInt(q) * p * BigInt(10000 - sp.haircutBps), 10000n);
          } else if (q < 0) {
            liab += roundHalfEvenBig(BigInt(-q) * p * BigInt(10000 + sp.maintBps), 10000n);
          }
        }
        return { coll, liab };
      };

      const statuses = [];
      for (const op of input.ops) {
        if (op.type === 'TRADE') {
          const oldQ = acct.qty(op.symbol);
          const p = acct.price(op.symbol);
          const newCash = acct.cash() - op.deltaQty * p - op.feeCents;
          const newQ = oldQ + op.deltaQty;
          const { coll, liab } = metrics(newCash, op.symbol, newQ);
          if (coll < liab) {
            statuses.push('REJECTED');
          } else {
            acct.setCash(newCash);
            acct.setQty(op.symbol, newQ, false);
            statuses.push('OK');
          }
        } else if (op.type === 'WITHDRAW') {
          if (acct.cash() < op.cents) {
            statuses.push('REJECTED');
          } else {
            const newCash = acct.cash() - op.cents;
            const { coll, liab } = metrics(newCash);
            if (coll < liab) statuses.push('REJECTED');
            else { acct.setCash(newCash); statuses.push('OK'); }
          }
        } else if (op.type === 'MARK_PRICE') {
          acct.setPrice(op.symbol, op.priceCents);
          let ran = false;
          while (true) {
            const { coll, liab } = metrics();
            if (coll >= liab) break;
            const shorts = acct.symbols()
              .filter(s => acct.qty(s) < 0)
              .map(s => {
                const q = acct.qty(s);
                const p = acct.price(s);
                const sp = acct.spec(s);
                const l = roundHalfEvenBig(BigInt(-q) * BigInt(p) * BigInt(10000 + sp.maintBps), 10000n);
                return { s, q, p, l };
              })
              .sort((a, b) => (b.l - a.l) || (a.s < b.s ? -1 : a.s > b.s ? 1 : 0));
            if (!shorts.length) break;
            const v = shorts[0];
            const pen = roundHalfEvenBig(BigInt(v.p) * penBps, 10000n);
            acct.setCash(acct.cash() - v.p - pen);
            acct.setQty(v.s, v.q + 1, true);
            ran = true;
          }
          statuses.push(ran ? 'LIQUIDATED' : 'HEALTHY');
        }
      }

      return {
        statuses,
        cashCents: acct.cash(),
        liqSteps: acct.liqCount(),
        positions: acct.symbols().map(s => ({ symbol: s, qty: acct.qty(s) })),
      };
    },
    buildTests() {
      return [
        {
          initialCashCents: 300,
          liqPenaltyBps: 500,
          assets: [
            { symbol: 'A', priceCents: 100, haircutBps: 1000, maintBps: 2000 },
            { symbol: 'B', priceCents: 100, haircutBps: 1000, maintBps: 2000 },
          ],
          ops: [
            { type: 'TRADE', symbol: 'A', deltaQty: -3, feeCents: 0 }, // cash=600, liab=360
            { type: 'TRADE', symbol: 'B', deltaQty: -2, feeCents: 0 }, // cash=800, liab=600
            { type: 'MARK_PRICE', symbol: 'A', priceCents: 220 }, // A liab=792, B liab=240 -> total 1032 > 800 -> partial liquidation!
          ],
        },
        ...this.sampleInputs(900404, 200).slice(170, 200),
      ];
    },
  },

  'cdn-origin-shield-swr': {
    id: 'cdn-origin-shield-swr',
    hostCode: HOST_CDN,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`TieredCacheStore\` (do NOT redeclare \`TieredCacheStore\`):

\`\`\`js
${HOST_CDN}
\`\`\`

Simulate a two-tier (\`"EDGE"\` and \`"SHIELD"\`) byte-capacity LRU cache with stale-while-revalidate (SWR) windows, negative-cache tombstones, and prefix purges.
\`input\`: \`{ edgeCapBytes, shieldCapBytes, negTtlSec, ops }\` (\`edgeCapBytes >= 1, shieldCapBytes >= 1, negTtlSec >= 1\`).
Instantiate \`const cache = new TieredCacheStore()\`, and maintain an \`origin\` map (\`key -> { ver, bytes, ttlSec, swrSec }\`) initially empty (\`originHits = 0\`).

Freshness & LRU eviction rules for an entry \`{ key, ver, bytes, negative, freshUntilMs, staleUntilMs }\` at request timestamp \`tsMs\`:
- **Fresh**: \`tsMs < freshUntilMs\`.
- **Stale-usable (SWR)**: \`freshUntilMs <= tsMs && tsMs < staleUntilMs\` (note: negative tombstones always have \`swrSec = 0\`, so \`staleUntilMs === freshUntilMs\`).
- **Dead / Expired**: \`tsMs >= staleUntilMs\`.
- Inserting/updating \`entry\` into \`tier\` (\`cap = tier === "EDGE" ? edgeCapBytes : shieldCapBytes\`):
  - First remove any existing entry for \`key\` in \`tier\` via \`cache.deleteRaw(tier, key, false)\` (overwrite is NOT an eviction!).
  - If \`entry.bytes > cap\`: do NOT store \`entry\` in \`tier\` (leave existing entries in \`tier\` untouched!).
  - Otherwise, while sum of \`bytes\` in \`tier\` plus \`entry.bytes\` exceeds \`cap\`, evict the oldest entry from \`cache.entriesInLruOrder(tier)[0]\` via \`cache.deleteRaw(tier, victimKey, true)\` (counts as eviction!), then call \`cache.upsertRaw(tier, key, entry)\`.

Operations in \`ops\`:
1. \`{ type: "PUBLISH_ORIGIN", key, ver, bytes, ttlSec, swrSec }\`: sets \`origin\` record for \`key\` (does NOT touch \`EDGE\` or \`SHIELD\`).
2. \`{ type: "DELETE_ORIGIN", key }\`: removes \`key\` from \`origin\` (does NOT touch \`EDGE\` or \`SHIELD\`).
3. \`{ type: "PURGE_PREFIX", prefix }\`: deletes every key starting with \`prefix\` from BOTH \`"EDGE"\` and \`"SHIELD"\` via \`cache.deleteRaw(tier, k, false)\` (purges do NOT count as LRU evictions!) and records \`removedCount\` (total keys deleted across both tiers).
4. \`{ type: "GET", tsMs, key }\`:
   - Check \`"EDGE"\`:
     - If **Fresh**: \`cache.touchLru("EDGE", key)\` and return \`entry.negative ? "EDGE_NEG" : ("EDGE_HIT:" + entry.ver)\`.
     - If **Stale-usable (SWR)**: remember \`staleReply = "EDGE_SWR:" + entry.ver\`, then synchronously **revalidate** \`key\` at \`tsMs\` (check \`"SHIELD"\`: if \`"SHIELD"\` has a **Fresh** entry, \`touchLru("SHIELD", key)\` and copy that exact entry — preserving its existing \`freshUntilMs\` and \`staleUntilMs\`! — into \`"EDGE"\`; otherwise fetch from \`origin\` at \`tsMs\` as below, writing the newly fetched entry into BOTH \`"SHIELD"\` and \`"EDGE"\`), and return \`staleReply\`!
     - If **Dead**: remove dead entry from \`"EDGE"\` via \`cache.deleteRaw("EDGE", key, false)\` and fall through to \`"SHIELD"\`.
   - On \`"EDGE"\` miss/dead, check \`"SHIELD"\`:
     - If \`"SHIELD"\` has a **Fresh** entry (note: \`"SHIELD"\` does NOT serve SWR stale — non-fresh entries in \`"SHIELD"\` are removed via \`deleteRaw("SHIELD", key, false)\` and miss to \`origin\`!): \`cache.touchLru("SHIELD", key)\`, copy that entry (preserving \`freshUntilMs\` & \`staleUntilMs\`) into \`"EDGE"\`, and return \`entry.negative ? "SHIELD_NEG" : ("SHIELD_HIT:" + entry.ver)\`.
   - On \`"SHIELD"\` miss/non-fresh, fetch \`origin\` (\`originHits += 1\`):
     - If \`key\` exists in \`origin\`: build \`{ key, ver: o.ver, bytes: o.bytes, negative: false, freshUntilMs: tsMs + o.ttlSec * 1000, staleUntilMs: tsMs + (o.ttlSec + o.swrSec) * 1000 }\`, insert into \`"SHIELD"\` then \`"EDGE"\`, and return \`"ORIGIN_HIT:" + o.ver\`.
     - If \`key\` is absent from \`origin\`: build negative tombstone \`{ key, ver: 0, bytes: 1, negative: true, freshUntilMs: tsMs + negTtlSec * 1000, staleUntilMs: tsMs + negTtlSec * 1000 }\`, insert into \`"SHIELD"\` then \`"EDGE"\`, and return \`"ORIGIN_NEG"\`.

Return \`{ responses, originHits, evictions: cache.evictionCount(), edgeKeys: cache.entriesInLruOrder("EDGE").map(e => e.key), shieldKeys: cache.entriesInLruOrder("SHIELD").map(e => e.key) }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const keys = ['img/a', 'img/b', 'api/x', 'api/y'];
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 10));
        let tsMs = 0;
        let ver = 1;
        const ops = [];
        for (let s = 0; s < nOps; s++) {
          tsMs += Math.floor(rng() * 3500);
          const key = keys[Math.floor(rng() * keys.length)];
          const p = rng();
          if (s === 0 || p < 0.34) {
            ops.push({
              type: 'PUBLISH_ORIGIN', key, ver: ver++,
              bytes: 2 + Math.floor(rng() * 6),
              ttlSec: 2 + Math.floor(rng() * 3),
              swrSec: 1 + Math.floor(rng() * 3),
            });
          } else if (p < 0.78) {
            ops.push({ type: 'GET', tsMs, key });
          } else if (p < 0.90) {
            ops.push({ type: 'PURGE_PREFIX', prefix: rng() < 0.5 ? 'img/' : 'api/' });
          } else {
            ops.push({ type: 'DELETE_ORIGIN', key });
          }
        }
        out.push({ edgeCapBytes: 6, shieldCapBytes: 10, negTtlSec: 2, ops });
      }
      return out;
    },
    oracle(input) {
      const TieredCacheStore = evalHostClass(HOST_CDN, 'TieredCacheStore');
      const cache = new TieredCacheStore();
      const caps = { EDGE: input.edgeCapBytes, SHIELD: input.shieldCapBytes };
      const origin = new Map();
      let originHits = 0;

      const insertInto = (tier, entry) => {
        const cap = caps[tier];
        cache.deleteRaw(tier, entry.key, false);
        if (entry.bytes > cap) return;
        let used = cache.entriesInLruOrder(tier).reduce((s, e) => s + e.bytes, 0);
        while (used + entry.bytes > cap) {
          const oldest = cache.entriesInLruOrder(tier)[0];
          cache.deleteRaw(tier, oldest.key, true);
          used -= oldest.bytes;
        }
        cache.upsertRaw(tier, entry.key, entry);
      };

      const fetchOriginAt = (key, tsMs) => {
        originHits += 1;
        const o = origin.get(key);
        const entry = o
          ? {
              key, ver: o.ver, bytes: o.bytes, negative: false,
              freshUntilMs: tsMs + o.ttlSec * 1000,
              staleUntilMs: tsMs + (o.ttlSec + o.swrSec) * 1000,
            }
          : {
              key, ver: 0, bytes: 1, negative: true,
              freshUntilMs: tsMs + input.negTtlSec * 1000,
              staleUntilMs: tsMs + input.negTtlSec * 1000,
            };
        insertInto('SHIELD', entry);
        insertInto('EDGE', entry);
        return entry;
      };

      const responses = [];
      for (const op of input.ops) {
        if (op.type === 'PUBLISH_ORIGIN') {
          origin.set(op.key, { ver: op.ver, bytes: op.bytes, ttlSec: op.ttlSec, swrSec: op.swrSec });
        } else if (op.type === 'DELETE_ORIGIN') {
          origin.delete(op.key);
        } else if (op.type === 'PURGE_PREFIX') {
          let rem = 0;
          for (const tier of ['EDGE', 'SHIELD']) {
            for (const e of cache.entriesInLruOrder(tier)) {
              if (e.key.startsWith(op.prefix)) {
                if (cache.deleteRaw(tier, e.key, false)) rem += 1;
              }
            }
          }
          responses.push(rem);
        } else if (op.type === 'GET') {
          const { tsMs, key } = op;
          const eEdge = cache.readRaw('EDGE', key);
          if (eEdge && tsMs < eEdge.freshUntilMs) {
            cache.touchLru('EDGE', key);
            responses.push(eEdge.negative ? 'EDGE_NEG' : `EDGE_HIT:${eEdge.ver}`);
            continue;
          }
          if (eEdge && tsMs < eEdge.staleUntilMs) {
            const staleReply = `EDGE_SWR:${eEdge.ver}`;
            const eShield = cache.readRaw('SHIELD', key);
            if (eShield && tsMs < eShield.freshUntilMs) {
              cache.touchLru('SHIELD', key);
              insertInto('EDGE', eShield);
            } else {
              if (eShield) cache.deleteRaw('SHIELD', key, false);
              fetchOriginAt(key, tsMs);
            }
            responses.push(staleReply);
            continue;
          }
          if (eEdge) cache.deleteRaw('EDGE', key, false);

          const eShield = cache.readRaw('SHIELD', key);
          if (eShield && tsMs < eShield.freshUntilMs) {
            cache.touchLru('SHIELD', key);
            insertInto('EDGE', eShield);
            responses.push(eShield.negative ? 'SHIELD_NEG' : `SHIELD_HIT:${eShield.ver}`);
          } else {
            if (eShield) cache.deleteRaw('SHIELD', key, false);
            const entry = fetchOriginAt(key, tsMs);
            responses.push(entry.negative ? 'ORIGIN_NEG' : `ORIGIN_HIT:${entry.ver}`);
          }
        }
      }

      return {
        responses,
        originHits,
        evictions: cache.evictionCount(),
        edgeKeys: cache.entriesInLruOrder('EDGE').map(e => e.key),
        shieldKeys: cache.entriesInLruOrder('SHIELD').map(e => e.key),
      };
    },
    buildTests() {
      return [
        {
          edgeCapBytes: 5,
          shieldCapBytes: 8,
          negTtlSec: 3,
          ops: [
            { type: 'GET', tsMs: 0, key: 'a/1' }, // ORIGIN_NEG (1 byte, fresh until 3000)
            { type: 'PUBLISH_ORIGIN', key: 'a/1', ver: 1, bytes: 4, ttlSec: 2, swrSec: 3 },
            { type: 'GET', tsMs: 2999, key: 'a/1' }, // EDGE_NEG!
            { type: 'GET', tsMs: 3000, key: 'a/1' }, // dead at 3000 -> ORIGIN_HIT:1 (fresh until 5000, swr until 8000)
            { type: 'PUBLISH_ORIGIN', key: 'a/1', ver: 2, bytes: 6, ttlSec: 4, swrSec: 2 }, // 6 > edgeCapBytes(5) <= shieldCapBytes(8)!
            { type: 'GET', tsMs: 5500, key: 'a/1' }, // EDGE_SWR:1! Revalidates from origin -> ver 2 fits SHIELD (6<=8) but > EDGE (6>5), so EDGE loses a/1 without evicting others!
            { type: 'GET', tsMs: 5600, key: 'a/1' }, // SHIELD_HIT:2!
          ],
        },
        ...this.sampleInputs(900505, 200).slice(170, 200),
      ];
    },
  },

  'drr-packet-shaper': {
    id: 'drr-packet-shaper',
    hostCode: HOST_DRR,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`FlowQueueBank\` (do NOT redeclare \`FlowQueueBank\`):

\`\`\`js
${HOST_DRR}
\`\`\`

Simulate a Deficit Round-Robin (DRR, Shreedhar & Varghese 1995) packet shaper with a strict-priority control queue and per-flow HEAD/TAIL byte-overflow drop policies.
\`input\`: \`{ strictBurstCapBytes, ops }\` (\`strictBurstCapBytes >= 1\`).
Instantiate \`const bank = new FlowQueueBank()\`, plus a FIFO \`strictQueue = []\` of \`{ pktId, bytes }\` control packets (no byte cap on \`strictQueue\`), and maintain a circular DRR **active list** \`activeRing = []\` of \`flowId\`s that currently have \`>= 1\` queued packet.

Operations in \`ops\`:
1. \`{ type: "CONFIG_FLOW", flowId, quantum, capBytes, dropPolicy }\` (\`quantum >= 1, capBytes >= 1, dropPolicy\` is \`"TAIL"\` or \`"HEAD"\`):
   - Calls \`bank.ensureFlow(flowId, quantum, capBytes, dropPolicy)\`. If \`capBytes\` shrank below current queued bytes on \`flowId\`, drop packets from the tail (if \`"TAIL"\`) or head (if \`"HEAD"\`) until total bytes \`<= capBytes\`, updating \`bank.setFlowState\` with the dropped packet count; if \`pkts\` becomes empty, reset \`deficit = 0\` and remove \`flowId\` from \`activeRing\`!
2. \`{ type: "ENQUEUE_STRICT", pktId, bytes }\` (\`bytes >= 1\`): pushes \`{ pktId, bytes }\` to \`strictQueue\`.
3. \`{ type: "ENQUEUE_FLOW", flowId, pktId, bytes }\` (\`bytes >= 1\`):
   - Let \`f = bank.getFlow(flowId)\` (ignore if \`f === null\`).
   - If \`bytes > f.capBytes\`: packet cannot ever fit -> drop incoming packet immediately (\`droppedCount = 1\`, existing queue unchanged!).
   - Else if \`f.dropPolicy === "TAIL"\`: if current queued bytes + \`bytes > f.capBytes\`, drop incoming packet (\`droppedCount = 1\`); else append \`{ pktId, bytes }\` (and if \`flowId\` was not in \`activeRing\`, append \`flowId\` to the tail of \`activeRing\` with \`deficit = 0\`).
   - Else (\`f.dropPolicy === "HEAD"\`): while current queued bytes + \`bytes > f.capBytes\`, shift & drop the oldest head packet (\`droppedCount += 1\`), then append \`{ pktId, bytes }\` (if \`flowId\` was not already in \`activeRing\`, append to \`activeRing\` with \`deficit = 0\`).
   - Commit via \`bank.setFlowState(flowId, deficit, pkts, droppedCount)\`.
4. \`{ type: "FLUSH_FLOW", flowId }\`:
   - If \`bank.getFlow(flowId)\` exists: drops all its currently queued packets (\`droppedCount = f.pkts.length\`), resets \`deficit = 0\`, removes \`flowId\` from \`activeRing\`, and calls \`bank.setFlowState(flowId, 0, [], droppedCount)\`.
5. \`{ type: "DRAIN", linkBudgetBytes }\` (\`linkBudgetBytes >= 1\`):
   - Let \`remLink = linkBudgetBytes\` and \`remStrict = strictBurstCapBytes\`.
   - **Phase A (Strict bypass)**: while \`strictQueue.length > 0\`, let \`h = strictQueue[0]\`; if \`h.bytes <= remLink && h.bytes <= remStrict\`, shift \`h\`, emit \`h.pktId\`, and deduct \`remLink -= h.bytes, remStrict -= h.bytes\`; else stop Phase A!
   - **Phase B (DRR ring)**: while \`activeRing.length > 0\`:
     - Before popping the front \`flowId = activeRing[0]\`, check if **any** flow currently in \`activeRing\` has a head packet \`pkts[0].bytes <= remLink\`; if **no** active flow's head packet fits in \`remLink\`, stop Phase B immediately WITHOUT rotating \`activeRing\` or adding \`quantum\`!
     - Otherwise pop \`flowId = activeRing.shift()\`, load \`f = bank.getFlow(flowId)\`, and add \`deficit = f.deficit + f.quantum\`.
     - While \`pkts.length > 0 && pkts[0].bytes <= deficit && pkts[0].bytes <= remLink\`: shift \`p = pkts.shift()\`, emit \`p.pktId\`, and deduct \`deficit -= p.bytes, remLink -= p.bytes\`.
     - If \`pkts.length === 0\`: **reset \`deficit = 0\`** (do NOT re-append \`flowId\` to \`activeRing\`) and save via \`bank.setFlowState(flowId, 0, [], 0)\`!
     - Else (\`pkts.length > 0\`): save \`bank.setFlowState(flowId, deficit, pkts, 0)\`, re-append \`flowId\` to the tail of \`activeRing\`, AND if \`pkts[0].bytes <= deficit\` (meaning it stopped ONLY because \`pkts[0].bytes > remLink\`!), stop Phase B!

Return \`{ transmitted, totalDrops: bank.dropCount(), activeRing, flows: bank.flowIds().map(id => { const f = bank.getFlow(id); return { flowId: id, deficit: f.deficit, queuedBytes: f.pkts.reduce((s, p) => s + p.bytes, 0) }; }) }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const fids = ['F1', 'F2', 'F3'];
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (3 + (i % 3)) : (7 + Math.floor(rng() * 10));
        let pSeq = 1;
        const ops = [
          { type: 'CONFIG_FLOW', flowId: 'F1', quantum: 40, capBytes: 90, dropPolicy: i % 2 ? 'HEAD' : 'TAIL' },
          { type: 'CONFIG_FLOW', flowId: 'F2', quantum: 60, capBytes: 100, dropPolicy: 'HEAD' },
        ];
        for (let s = 2; s < nOps; s++) {
          const p = rng();
          const fid = fids[Math.floor(rng() * 2)];
          if (p < 0.44) {
            ops.push({ type: 'ENQUEUE_FLOW', flowId: fid, pktId: `P${pSeq++}`, bytes: 20 + Math.floor(rng() * 65) });
          } else if (p < 0.58) {
            ops.push({ type: 'ENQUEUE_STRICT', pktId: `S${pSeq++}`, bytes: 15 + Math.floor(rng() * 45) });
          } else if (p < 0.84) {
            ops.push({ type: 'DRAIN', linkBudgetBytes: 50 + Math.floor(rng() * 130) });
          } else if (p < 0.92) {
            ops.push({ type: 'CONFIG_FLOW', flowId: fid, quantum: 30 + Math.floor(rng() * 40), capBytes: 50 + Math.floor(rng() * 60), dropPolicy: rng() < 0.5 ? 'HEAD' : 'TAIL' });
          } else {
            ops.push({ type: 'FLUSH_FLOW', flowId: fid });
          }
        }
        out.push({ strictBurstCapBytes: 50, ops });
      }
      return out;
    },
    oracle(input) {
      const FlowQueueBank = evalHostClass(HOST_DRR, 'FlowQueueBank');
      const bank = new FlowQueueBank();
      const strictQueue = [];
      const activeRing = [];
      const transmitted = [];

      const removeFromRing = (fid) => {
        const idx = activeRing.indexOf(fid);
        if (idx !== -1) activeRing.splice(idx, 1);
      };

      for (const op of input.ops) {
        if (op.type === 'CONFIG_FLOW') {
          bank.ensureFlow(op.flowId, op.quantum, op.capBytes, op.dropPolicy);
          const f = bank.getFlow(op.flowId);
          let sum = f.pkts.reduce((s, p) => s + p.bytes, 0);
          let drops = 0;
          while (sum > f.capBytes && f.pkts.length > 0) {
            const remP = f.dropPolicy === 'TAIL' ? f.pkts.pop() : f.pkts.shift();
            sum -= remP.bytes;
            drops += 1;
          }
          if (f.pkts.length === 0) {
            removeFromRing(op.flowId);
            bank.setFlowState(op.flowId, 0, [], drops);
          } else {
            bank.setFlowState(op.flowId, f.deficit, f.pkts, drops);
          }
        } else if (op.type === 'ENQUEUE_STRICT') {
          strictQueue.push({ pktId: op.pktId, bytes: op.bytes });
        } else if (op.type === 'ENQUEUE_FLOW') {
          const f = bank.getFlow(op.flowId);
          if (!f) continue;
          if (op.bytes > f.capBytes) {
            bank.setFlowState(op.flowId, f.deficit, f.pkts, 1);
            continue;
          }
          let sum = f.pkts.reduce((s, p) => s + p.bytes, 0);
          if (f.dropPolicy === 'TAIL') {
            if (sum + op.bytes > f.capBytes) {
              bank.setFlowState(op.flowId, f.deficit, f.pkts, 1);
            } else {
              const wasEmpty = f.pkts.length === 0;
              f.pkts.push({ pktId: op.pktId, bytes: op.bytes });
              if (wasEmpty && !activeRing.includes(op.flowId)) activeRing.push(op.flowId);
              bank.setFlowState(op.flowId, wasEmpty ? 0 : f.deficit, f.pkts, 0);
            }
          } else {
            let drops = 0;
            while (sum + op.bytes > f.capBytes && f.pkts.length > 0) {
              const old = f.pkts.shift();
              sum -= old.bytes;
              drops += 1;
            }
            const inRing = activeRing.includes(op.flowId);
            f.pkts.push({ pktId: op.pktId, bytes: op.bytes });
            if (!inRing) activeRing.push(op.flowId);
            bank.setFlowState(op.flowId, inRing ? f.deficit : 0, f.pkts, drops);
          }
        } else if (op.type === 'FLUSH_FLOW') {
          const f = bank.getFlow(op.flowId);
          if (!f) continue;
          removeFromRing(op.flowId);
          bank.setFlowState(op.flowId, 0, [], f.pkts.length);
        } else if (op.type === 'DRAIN') {
          let remLink = op.linkBudgetBytes;
          let remStrict = input.strictBurstCapBytes;
          while (strictQueue.length > 0) {
            const h = strictQueue[0];
            if (h.bytes <= remLink && h.bytes <= remStrict) {
              strictQueue.shift();
              transmitted.push(h.pktId);
              remLink -= h.bytes;
              remStrict -= h.bytes;
            } else break;
          }
          while (activeRing.length > 0) {
            const anyFits = activeRing.some(fid => {
              const fl = bank.getFlow(fid);
              return fl && fl.pkts.length > 0 && fl.pkts[0].bytes <= remLink;
            });
            if (!anyFits) break;
            const fid = activeRing.shift();
            const f = bank.getFlow(fid);
            let deficit = f.deficit + f.quantum;
            const pkts = f.pkts;
            while (pkts.length > 0 && pkts[0].bytes <= deficit && pkts[0].bytes <= remLink) {
              const p = pkts.shift();
              transmitted.push(p.pktId);
              deficit -= p.bytes;
              remLink -= p.bytes;
            }
            if (pkts.length === 0) {
              bank.setFlowState(fid, 0, [], 0);
            } else {
              bank.setFlowState(fid, deficit, pkts, 0);
              activeRing.push(fid);
              if (pkts[0].bytes <= deficit) break;
            }
          }
        }
      }

      return {
        transmitted,
        totalDrops: bank.dropCount(),
        activeRing,
        flows: bank.flowIds().map(id => {
          const f = bank.getFlow(id);
          return {
            flowId: id,
            deficit: f.deficit,
            queuedBytes: f.pkts.reduce((s, p) => s + p.bytes, 0),
          };
        }),
      };
    },
    buildTests() {
      return [
        ...this.sampleInputs(900606, 200).slice(170, 200),
      ];
    },
  },

  'bitemporal-rate-intervals': {
    id: 'bitemporal-rate-intervals',
    hostCode: HOST_BITEMPORAL,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`SpanHistoryStore\` (do NOT redeclare \`SpanHistoryStore\`):

\`\`\`js
${HOST_BITEMPORAL}
\`\`\`

Maintain an append-only bitemporal database of half-open daily rate intervals \`[validFrom, validTo)\` across transaction sequence numbers \`txSeq = 1, 2, ...\`.
\`input\`: \`{ ops }\`. Instantiate \`const store = new SpanHistoryStore()\`, \`nextRowId = 1\`, \`curTx = 0\`.
Every stored row has \`{ rowId, key, validFrom, validTo, rateCents, createdTx, retiredTx: null }\` (\`validFrom < validTo\` integers). A row is **visible as of \`asOfTx\`** iff \`createdTx <= asOfTx && (retiredTx === null || retiredTx > asOfTx)\`.

Operations in \`ops\`:
1. \`{ type: "UPSERT_SPAN", key, validFrom, validTo, rateCents }\` (\`validFrom < validTo\`):
   - Advances \`curTx += 1\`.
   - Find all currently live rows (\`retiredTx === null\`) for \`key\` whose half-open \`[r.validFrom, r.validTo)\` strictly overlaps \`[validFrom, validTo)\` (\`r.validFrom < validTo && r.validTo > validFrom\`), ordered by \`r.rowId\` ascending:
     - For each such overlapping row \`r\`: call \`store.retireRow(r.rowId, curTx)\`.
     - If \`r.validFrom < validFrom\`: append left remnant \`{ rowId: nextRowId++, key, validFrom: r.validFrom, validTo: validFrom, rateCents: r.rateCents, createdTx: curTx, retiredTx: null }\`.
     - If \`r.validTo > validTo\`: append right remnant \`{ rowId: nextRowId++, key, validFrom: validTo, validTo: r.validTo, rateCents: r.rateCents, createdTx: curTx, retiredTx: null }\`.
   - Finally append the new span \`{ rowId: nextRowId++, key, validFrom, validTo, rateCents, createdTx: curTx, retiredTx: null }\`, and record \`curTx\`.
2. \`{ type: "RETRACT_SPAN", key, validFrom, validTo }\` (\`validFrom < validTo\`):
   - Advances \`curTx += 1\`.
   - Same clipping/retirement of overlapping currently live rows (\`retiredTx === null\`) for \`key\` in ascending \`r.rowId\` order (appending any left/right non-overlapping remnants with \`createdTx: curTx\`), WITHOUT appending a replacement span! Record \`curTx\`.
3. \`{ type: "QUERY_INTEGRAL", key, asOfTx, queryFrom, queryTo }\` (\`queryFrom < queryTo\`):
   - Does NOT increment \`curTx\`.
   - Over all rows for \`key\` visible as of \`asOfTx\`, sum \`r.rateCents * overlapDays\` where \`overlapDays = Math.max(0, Math.min(r.validTo, queryTo) - Math.max(r.validFrom, queryFrom))\`, and record that integer sum.

Return \`{ outputs, totalRows: store.totalRowCount(), finalTx: curTx }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const keys = ['planA', 'planB'];
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 10));
        let txEst = 0;
        const ops = [];
        for (let s = 0; s < nOps; s++) {
          const key = keys[Math.floor(rng() * keys.length)];
          const lo = Math.floor(rng() * 15);
          const hi = lo + 1 + Math.floor(rng() * 10);
          const p = rng();
          if (s === 0 || p < 0.48) {
            txEst += 1;
            ops.push({ type: 'UPSERT_SPAN', key, validFrom: lo, validTo: hi, rateCents: -20 + Math.floor(rng() * 80) });
          } else if (p < 0.68) {
            txEst += 1;
            ops.push({ type: 'RETRACT_SPAN', key, validFrom: lo, validTo: hi });
          } else {
            ops.push({ type: 'QUERY_INTEGRAL', key, asOfTx: Math.floor(rng() * (txEst + 2)), queryFrom: lo, queryTo: hi });
          }
        }
        out.push({ ops });
      }
      return out;
    },
    oracle(input) {
      const SpanHistoryStore = evalHostClass(HOST_BITEMPORAL, 'SpanHistoryStore');
      const store = new SpanHistoryStore();
      let nextRowId = 1;
      let curTx = 0;
      const outputs = [];

      const clipOverlaps = (key, lo, hi, tx) => {
        const live = store.rowsForKey(key)
          .filter(r => r.retiredTx === null && r.validFrom < hi && r.validTo > lo)
          .sort((a, b) => a.rowId - b.rowId);
        for (const r of live) {
          store.retireRow(r.rowId, tx);
          if (r.validFrom < lo) {
            store.appendRow({
              rowId: nextRowId++, key, validFrom: r.validFrom, validTo: lo,
              rateCents: r.rateCents, createdTx: tx, retiredTx: null,
            });
          }
          if (r.validTo > hi) {
            store.appendRow({
              rowId: nextRowId++, key, validFrom: hi, validTo: r.validTo,
              rateCents: r.rateCents, createdTx: tx, retiredTx: null,
            });
          }
        }
      };

      for (const op of input.ops) {
        if (op.type === 'UPSERT_SPAN') {
          curTx += 1;
          clipOverlaps(op.key, op.validFrom, op.validTo, curTx);
          store.appendRow({
            rowId: nextRowId++, key: op.key, validFrom: op.validFrom, validTo: op.validTo,
            rateCents: op.rateCents, createdTx: curTx, retiredTx: null,
          });
          outputs.push(curTx);
        } else if (op.type === 'RETRACT_SPAN') {
          curTx += 1;
          clipOverlaps(op.key, op.validFrom, op.validTo, curTx);
          outputs.push(curTx);
        } else if (op.type === 'QUERY_INTEGRAL') {
          let sum = 0;
          for (const r of store.rowsForKey(op.key)) {
            if (r.createdTx <= op.asOfTx && (r.retiredTx === null || r.retiredTx > op.asOfTx)) {
              const ov = Math.max(0, Math.min(r.validTo, op.queryTo) - Math.max(r.validFrom, op.queryFrom));
              sum += r.rateCents * ov;
            }
          }
          outputs.push(sum || 0);
        }
      }

      return { outputs, totalRows: store.totalRowCount(), finalTx: curTx };
    },
    buildTests() {
      return [
        {
          ops: [
            { type: 'UPSERT_SPAN', key: 'k', validFrom: 0, validTo: 10, rateCents: 10 }, // tx 1: row 1 [0,10)@10
            { type: 'UPSERT_SPAN', key: 'k', validFrom: 3, validTo: 7, rateCents: 50 },  // tx 2: retires row 1, adds [0,3)@10, [7,10)@10, [3,7)@50
            { type: 'RETRACT_SPAN', key: 'k', validFrom: 2, validTo: 8 },                // tx 3: clips to [0,2)@10 and [8,10)@10
            { type: 'QUERY_INTEGRAL', key: 'k', asOfTx: 1, queryFrom: 0, queryTo: 10 },  // 100
            { type: 'QUERY_INTEGRAL', key: 'k', asOfTx: 2, queryFrom: 0, queryTo: 10 },  // 30 + 200 + 30 = 260
            { type: 'QUERY_INTEGRAL', key: 'k', asOfTx: 3, queryFrom: 0, queryTo: 10 },  // 20 + 20 = 40
          ],
        },
        ...this.sampleInputs(900707, 200).slice(170, 200),
      ];
    },
  },

  'vcg-bundle-auction': {
    id: 'vcg-bundle-auction',
    hostCode: HOST_VCG,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`AuctionBidBook\` (do NOT redeclare \`AuctionBidBook\`):

\`\`\`js
${HOST_VCG}
\`\`\`

Clear single-minded combinatorial bundle auctions with bidder-group mutual exclusion and exact Vickrey-Clarke-Groves (VCG) group payments.
\`input\`: \`{ numItems, ops }\` (\`1 <= numItems <= 6\`, items numbered \`0 .. numItems - 1\`).
Instantiate \`const book = new AuctionBidBook()\`.

Operations in \`ops\`:
1. \`{ type: "BID", id, group, items, bidCents, expiresMs }\` (non-empty array \`items\` of distinct integers in \`0 .. numItems - 1\`, \`bidCents >= 1\`): calls \`book.submitBid(...)\` (keep max active bids small, \`<= 12\`).
2. \`{ type: "CANCEL", id }\`: calls \`book.cancelBid(id)\`.
3. \`{ type: "CLEAR", nowSec }\`:
   - Fetch currently active non-expired bids via \`book.activeBidsAt(nowSec)\` (note \`nowSec\` is in seconds while \`expiresMs\` is in milliseconds; \`activeBidsAt(nowSec)\` already filters \`expiresMs > nowSec * 1000\`).
   - A subset \`S\` of active bids is **feasible** iff no two bids in \`S\` share any item AND no two bids in \`S\` have the same \`group\`!
   - Select the optimal feasible subset \`S*\` maximizing **social welfare** \`W(S) = sum_{b in S} b.bidCents\`, breaking ties by:
     1. **Fewer total distinct items consumed** (\`sum_{b in S} b.items.length\` smaller).
     2. **Lexicographically smallest sorted winning bid ID tuple** (where each candidate \`S\`'s IDs are sorted in ascending UTF-16 order \`[id_1, id_2, ...]\` and compared element-by-element in UTF-16, shorter prefix winning if all prefix elements match).
   - For each winning bid \`w in S*\` (sorted by \`w.id\` ascending UTF-16), compute its exact **group-excluded VCG payment**:
     - Let \`W_without_group\` be the maximum feasible social welfare achievable using only active bids at \`nowSec\` whose \`group !== w.group\` (excluding ALL bids belonging to \`w.group\`!).
     - Let \`W_others = W(S*) - w.bidCents\`.
     - \`vcgPaymentCents = W_without_group - W_others\` (\`>= 0\`).
   - Push \`{ welfareCents: W(S*), winners: S*_sorted.map(w => ({ id: w.id, paymentCents: vcgPaymentCents })) }\` to \`clearings\` (note: \`CLEAR\` is a read-only auction clearing query and does NOT cancel or consume the bids).

Return \`{ clearings }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const groups = ['G1', 'G2', 'G3', 'G4'];
      const out = [];
      for (let i = 0; i < count; i++) {
        const numItems = 3 + (i % 3);
        const nOps = i < 160 ? (3 + (i % 3)) : (6 + Math.floor(rng() * 7));
        const ops = [];
        const ids = [];
        for (let s = 1; s <= nOps; s++) {
          if (s === nOps || (ids.length >= 2 && rng() < 0.30)) {
            ops.push({ type: 'CLEAR', nowSec: 1 + Math.floor(rng() * 8) });
          } else if (ids.length >= 2 && rng() < 0.18) {
            ops.push({ type: 'CANCEL', id: ids[Math.floor(rng() * ids.length)] });
          } else {
            const id = (s % 2 ? 'b_' : 'B_') + s;
            ids.push(id);
            const maskLen = 1 + Math.floor(rng() * Math.min(3, numItems));
            const itemSet = new Set();
            while (itemSet.size < maskLen) itemSet.add(Math.floor(rng() * numItems));
            ops.push({
              type: 'BID',
              id,
              group: groups[Math.floor(rng() * groups.length)],
              items: [...itemSet].sort((a, b) => a - b),
              bidCents: 20 + Math.floor(rng() * 140),
              expiresMs: (3 + Math.floor(rng() * 8)) * 1000,
            });
          }
        }
        out.push({ numItems, ops });
      }
      return out;
    },
    oracle(input) {
      const AuctionBidBook = evalHostClass(HOST_VCG, 'AuctionBidBook');
      const book = new AuctionBidBook();
      const cmpUtf16 = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

      function solveBest(bids) {
        let best = { welfare: 0, itemCount: 0, ids: [], chosen: [] };
        const usedGroups = new Set();

        function better(cand, cur) {
          if (cand.welfare !== cur.welfare) return cand.welfare > cur.welfare;
          if (cand.itemCount !== cur.itemCount) return cand.itemCount < cur.itemCount;
          const len = Math.min(cand.ids.length, cur.ids.length);
          for (let i = 0; i < len; i++) {
            const c = cmpUtf16(cand.ids[i], cur.ids[i]);
            if (c !== 0) return c < 0;
          }
          return cand.ids.length < cur.ids.length;
        }

        const picked = [];
        function dfs(idx, itemMask, welfare, itemCount) {
          if (idx === bids.length) {
            const ids = picked.map(b => b.id).sort(cmpUtf16);
            const cand = { welfare, itemCount, ids, chosen: [...picked] };
            if (better(cand, best)) best = cand;
            return;
          }
          dfs(idx + 1, itemMask, welfare, itemCount);
          const b = bids[idx];
          if (!usedGroups.has(b.group) && (itemMask & b.mask) === 0) {
            usedGroups.add(b.group);
            picked.push(b);
            dfs(idx + 1, itemMask | b.mask, welfare + b.bidCents, itemCount + b.items.length);
            picked.pop();
            usedGroups.delete(b.group);
          }
        }
        dfs(0, 0, 0, 0);
        return best;
      }

      const clearings = [];
      for (const op of input.ops) {
        if (op.type === 'BID') book.submitBid(op);
        else if (op.type === 'CANCEL') book.cancelBid(op.id);
        else if (op.type === 'CLEAR') {
          const active = book.activeBidsAt(op.nowSec).map(b => ({
            ...b,
            mask: b.items.reduce((m, it) => m | (1 << it), 0),
          }));
          const opt = solveBest(active);
          const winnersSorted = [...opt.chosen].sort((a, b) => cmpUtf16(a.id, b.id));
          const winners = winnersSorted.map(w => {
            const filtered = active.filter(b => b.group !== w.group);
            const withoutGrp = solveBest(filtered).welfare;
            const others = opt.welfare - w.bidCents;
            return { id: w.id, paymentCents: withoutGrp - others };
          });
          clearings.push({ welfareCents: opt.welfare, winners });
        }
      }
      return { clearings };
    },
    buildTests() {
      return [
        {
          numItems: 3,
          ops: [
            // Group G1 submits two bids: B1 on [0] for 100, and B2 on [0,1] for 95!
            // If someone forgets to exclude ALL of G1 when computing B1's VCG payment, B2 would falsely set B1's price to 95 instead of G2's 60!
            { type: 'BID', id: 'B1', group: 'G1', items: [0], bidCents: 100, expiresMs: 5000 },
            { type: 'BID', id: 'B2', group: 'G1', items: [0, 1], bidCents: 95, expiresMs: 5000 },
            { type: 'BID', id: 'C1', group: 'G2', items: [0], bidCents: 60, expiresMs: 5000 },
            { type: 'CLEAR', nowSec: 4 },
            { type: 'CLEAR', nowSec: 5 }, // expiresMs=5000 is NOT > 5*1000!
          ],
        },
        ...this.sampleInputs(900808, 200).slice(170, 200),
      ];
    },
  },

  'semver-lock-resolver': {
    id: 'semver-lock-resolver',
    hostCode: HOST_SEMVER,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`RegistryCatalog\` (do NOT redeclare \`RegistryCatalog\`):

\`\`\`js
${HOST_SEMVER}
\`\`\`

Resolve minimal closed dependency graphs over semantic versions \`"major.minor.patch"\` with yanked releases, mutual conflict ranges, and lockfile pin retention.
\`input\`: \`{ ops }\`. Instantiate \`const reg = new RegistryCatalog()\`.
Version comparison & half-open range matching:
- Parse \`"M.m.p"\` as integer 3-tuple \`[M, m, p]\` compared lexicographically numerically (\`"1.10.0" > "1.2.9"\`!).
- A constraint \`{ pkg, minVer, maxVer }\` matches \`ver\` iff \`cmp(ver, minVer) >= 0 && (maxVer === null || cmp(ver, maxVer) < 0)\`.

Operations in \`ops\`:
1. \`{ type: "PUBLISH", pkg, ver, deps, conflicts }\`: calls \`reg.publish(pkg, ver, deps, conflicts)\` where \`deps\` and \`conflicts\` are arrays of \`{ pkg, minVer, maxVer }\` (note: cyclic dependencies between selected releases ARE allowed as long as every constraint is satisfied!).
2. \`{ type: "YANK", pkg, ver, yanked }\`: calls \`reg.setYanked(pkg, ver, yanked)\`.
3. \`{ type: "RESOLVE", roots, lockfile }\` where \`roots\` is \`[{ pkg, minVer, maxVer }, ...]\` and \`lockfile\` is \`{ [pkg]: "M.m.p" }\`:
   - Find an assignment \`A\` mapping a set of installed packages to **non-yanked** published versions (at most one version per package!) such that:
     1. Every root constraint in \`roots\` is satisfied by \`A[r.pkg]\`.
     2. For every installed package \`p in A\`, every dependency \`d\` of \`(p, A[p])\` is also in \`A\` and \`A[d.pkg]\` matches \`[d.minVer, d.maxVer)\`.
     3. **Minimal reachability closure**: every installed package \`p in A\` is reachable from \`roots\` via the selected versions' \`deps\` edges (no extraneous unreferenced packages!).
     4. **Symmetric conflict freedom**: for every installed \`(p, A[p])\`, no conflict \`c\` of \`(p, A[p])\` matches an installed \`A[c.pkg]\`.
   - If no valid assignment exists, push \`"UNSAT"\`.
   - Otherwise select the unique optimal valid assignment maximizing:
     1. **Locked pin hits**: count of installed packages \`p in A\` where \`lockfile[p] === A[p]\`.
     2. **Fewer total installed packages** (\`|A|\` smaller).
     3. Comparing candidate assignments across the union of package names in **ascending UTF-16 \`pkg\` order**: at the first package \`p\` where the two assignments differ, prefer the one that installs a **higher semantic version \`[M, m, p]\`** (preferring an installed version over not installing \`p\` if steps 1 and 2 tied).
   - Push object \`{ [pkg]: ver }\` (keys sorted in ascending UTF-16 \`pkg\` order).

Return \`{ resolutions }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const pkgs = ['app', 'core', 'net', 'util'];
      const vers = ['1.0.0', '1.2.0', '1.10.0', '2.0.0'];
      const out = [];
      for (let i = 0; i < count; i++) {
        const ops = [];
        for (const p of pkgs) {
          const nV = 2 + (i % 2);
          for (let v = 0; v < nV; v++) {
            const ver = vers[v + (rng() < 0.4 ? 1 : 0)] || vers[v];
            if (ops.some(o => o.pkg === p && o.ver === ver)) continue;
            const deps = [];
            const conflicts = [];
            const idx = pkgs.indexOf(p);
            if (idx < pkgs.length - 1 && rng() < 0.7) {
              const target = pkgs[idx + 1 + Math.floor(rng() * (pkgs.length - idx - 1))];
              deps.push({ pkg: target, minVer: '1.0.0', maxVer: rng() < 0.5 ? '2.0.0' : null });
            }
            if (idx === 1 && rng() < 0.35) {
              conflicts.push({ pkg: 'util', minVer: '1.10.0', maxVer: null });
            }
            ops.push({ type: 'PUBLISH', pkg: p, ver, deps, conflicts });
          }
        }
        if (rng() < 0.4) {
          ops.push({ type: 'YANK', pkg: 'util', ver: '1.10.0', yanked: true });
        }
        ops.push({
          type: 'RESOLVE',
          roots: [{ pkg: 'app', minVer: '1.0.0', maxVer: null }],
          lockfile: rng() < 0.6 ? { util: '1.0.0', core: '1.0.0' } : {},
        });
        out.push({ ops });
      }
      // Sort ascending by op count so shortest inputs come first!
      out.sort((a, b) => a.ops.length - b.ops.length);
      return out;
    },
    oracle(input) {
      const RegistryCatalog = evalHostClass(HOST_SEMVER, 'RegistryCatalog');
      const reg = new RegistryCatalog();
      const parseV = (s) => s.split('.').map(Number);
      const cmpV = (a, b) => {
        const pa = parseV(a), pb = parseV(b);
        return (pa[0] - pb[0]) || (pa[1] - pb[1]) || (pa[2] - pb[2]);
      };
      const matches = (ver, c) => cmpV(ver, c.minVer) >= 0 && (c.maxVer === null || cmpV(ver, c.maxVer) < 0);

      const resolutions = [];
      for (const op of input.ops) {
        if (op.type === 'PUBLISH') reg.publish(op.pkg, op.ver, op.deps, op.conflicts);
        else if (op.type === 'YANK') reg.setYanked(op.pkg, op.ver, op.yanked);
        else if (op.type === 'RESOLVE') {
          const lock = op.lockfile || {};
          // Discover all potentially reachable package names
          const allPkgs = new Set();
          const q = op.roots.map(r => r.pkg);
          while (q.length) {
            const p = q.shift();
            if (allPkgs.has(p)) continue;
            allPkgs.add(p);
            for (const rel of reg.releasesOf(p)) {
              for (const d of rel.deps) if (!allPkgs.has(d.pkg)) q.push(d.pkg);
            }
          }
          const pkgList = [...allPkgs].sort();
          const optionsByPkg = new Map();
          for (const p of pkgList) {
            optionsByPkg.set(p, [null, ...reg.releasesOf(p).filter(r => !r.yanked)]);
          }

          let best = null;
          const assign = new Map(); // pkg -> releaseObj

          const isBetter = (cand, cur) => {
            if (!cur) return true;
            if (cand.lockHits !== cur.lockHits) return cand.lockHits > cur.lockHits;
            if (cand.size !== cur.size) return cand.size < cur.size;
            for (const p of pkgList) {
              const va = cand.map.get(p) ?? null;
              const vb = cur.map.get(p) ?? null;
              if (va === vb) continue;
              if (va !== null && vb === null) return true;
              if (va === null && vb !== null) return false;
              return cmpV(va, vb) > 0;
            }
            return false;
          };

          function dfs(idx) {
            if (idx === pkgList.length) {
              // 1. Check roots
              for (const r of op.roots) {
                const rel = assign.get(r.pkg);
                if (!rel || !matches(rel.ver, r)) return;
              }
              // 2. Check deps & conflicts
              for (const [, rel] of assign.entries()) {
                for (const d of rel.deps) {
                  const target = assign.get(d.pkg);
                  if (!target || !matches(target.ver, d)) return;
                }
                for (const c of rel.conflicts) {
                  const target = assign.get(c.pkg);
                  if (target && matches(target.ver, c)) return;
                }
              }
              // 3. Check minimal reachability from roots
              const reach = new Set();
              const rq = op.roots.map(r => r.pkg);
              while (rq.length) {
                const curP = rq.shift();
                if (reach.has(curP)) continue;
                reach.add(curP);
                const rel = assign.get(curP);
                if (rel) {
                  for (const d of rel.deps) if (!reach.has(d.pkg)) rq.push(d.pkg);
                }
              }
              if (reach.size !== assign.size) return;

              let lockHits = 0;
              const verMap = new Map();
              for (const [p, rel] of assign.entries()) {
                verMap.set(p, rel.ver);
                if (lock[p] === rel.ver) lockHits += 1;
              }
              const cand = { lockHits, size: assign.size, map: verMap };
              if (isBetter(cand, best)) best = cand;
              return;
            }
            const p = pkgList[idx];
            for (const opt of optionsByPkg.get(p)) {
              if (opt === null) assign.delete(p);
              else assign.set(p, opt);
              dfs(idx + 1);
            }
            assign.delete(p);
          }

          dfs(0);
          if (!best) resolutions.push('UNSAT');
          else {
            const obj = {};
            for (const p of [...best.map.keys()].sort()) obj[p] = best.map.get(p);
            resolutions.push(obj);
          }
        }
      }
      return { resolutions };
    },
    buildTests() {
      return [
        {
          ops: [
            // String vs numeric semver trap ("1.10.0" > "1.2.0") + extraneous unreachable lockfile pin trap!
            { type: 'PUBLISH', pkg: 'app', ver: '1.0.0', deps: [{ pkg: 'lib', minVer: '1.0.0', maxVer: '2.0.0' }], conflicts: [] },
            { type: 'PUBLISH', pkg: 'app', ver: '2.0.0', deps: [], conflicts: [] },
            { type: 'PUBLISH', pkg: 'lib', ver: '1.2.0', deps: [], conflicts: [] },
            { type: 'PUBLISH', pkg: 'lib', ver: '1.10.0', deps: [], conflicts: [] },
            // Lockfile pins lib@1.2.0 -> installing app@1.0.0 + lib@1.2.0 gets 1 lockHit vs app@2.0.0 getting 0 lockHits!
            { type: 'RESOLVE', roots: [{ pkg: 'app', minVer: '1.0.0', maxVer: null }], lockfile: { lib: '1.2.0' } },
            // With empty lockfile: 0 lockHits -> fewer packages (|A|=1: app@2.0.0) beats |A|=2!
            { type: 'RESOLVE', roots: [{ pkg: 'app', minVer: '1.0.0', maxVer: null }], lockfile: {} },
            // Constrain app < 2.0.0 with empty lockfile -> picks lib@1.10.0 (numeric 10 > 2)!
            { type: 'RESOLVE', roots: [{ pkg: 'app', minVer: '1.0.0', maxVer: '2.0.0' }], lockfile: {} },
          ],
        },
        ...this.sampleInputs(900909, 200).slice(170, 200),
      ];
    },
  },

  'hierarchical-sliding-quota': {
    id: 'hierarchical-sliding-quota',
    hostCode: HOST_QUOTA,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`UsageEventStore\` (do NOT redeclare \`UsageEventStore\`):

\`\`\`js
${HOST_QUOTA}
\`\`\`

Enforce a hierarchical user/team sliding-window token quota with a shared non-refundable org burst reserve and partial standard-token refunds.
\`input\`: \`{ windowSec, userLimit, teamLimit, initialOrgBurst, ops }\` (\`windowSec >= 1, userLimit >= 1, teamLimit >= userLimit, initialOrgBurst >= 0\`).
Instantiate \`const store = new UsageEventStore()\`, with \`orgBurstAvail = initialOrgBurst\`.
Note on half-open sliding window & host query:
- At timestamp \`tsMs\`, the active sliding window is **half-open** \`(tsMs - windowSec * 1000, tsMs]\` (strictly greater than \`tsMs - windowSec * 1000\`, inclusive of \`tsMs\`; notice \`store.queryClosedMs\` is closed on both ends, so filter \`r.tsMs > tsMs - windowSec * 1000\`!).
- Each accepted request \`reqId\` splits its \`tokens\` into \`stdTokens\` (counted inside both the user's and the team's sliding window!) plus \`burstTokens\` (drawn permanently from \`orgBurstAvail\`, NOT counted in future sliding-window sums!).

Operations in \`ops\` (ordered by non-decreasing \`tsMs >= 0\`):
1. \`{ tsMs, type: "CONSUME", reqId, team, user, tokens }\` (\`tokens >= 1\`):
   - Reject (\`"REJECTED"\`) if \`store.getRecord(reqId) !== null\`.
   - Let \`userUsed\` be \`sum(r.stdTokens)\` for records of \`(team, user)\` in \`(tsMs - windowSec * 1000, tsMs]\`, and \`teamUsed\` be \`sum(r.stdTokens)\` for records of \`team\` in \`(tsMs - windowSec * 1000, tsMs]\`.
   - Maximum standard tokens allocatable without exceeding EITHER \`userLimit\` or \`teamLimit\` is \`maxStd = Math.max(0, Math.min(userLimit - userUsed, teamLimit - teamUsed))\`.
   - Put \`stdTokens = Math.min(tokens, maxStd)\` and \`burstNeeded = tokens - stdTokens\`.
   - If \`burstNeeded > orgBurstAvail\`: reject atomically (\`"REJECTED"\`, leaving \`orgBurstAvail\` and \`store\` unchanged!).
   - Otherwise deduct \`orgBurstAvail -= burstNeeded\`, if \`burstNeeded > 0\` call \`store.addBurstConsumed(burstNeeded)\`, append \`{ reqId, tsMs, team, user, stdTokens, burstTokens: burstNeeded }\` to \`store\`, and record \`burstNeeded > 0 ? ("BURST:" + burstNeeded) : "OK"\`.
2. \`{ tsMs, type: "REFUND", reqId, tokens }\` (\`tokens >= 1\`):
   - Look up \`r = store.getRecord(reqId)\`. If missing, record \`"MISS"\`.
   - Refund reduces ONLY \`r.stdTokens\` (burst tokens are non-refundable!): \`credited = Math.min(r.stdTokens, tokens)\`, call \`store.updateStandardUsed(reqId, r.stdTokens - credited)\`, and record \`"REFUNDED:" + credited\`.
3. \`{ tsMs, type: "REPLENISH_BURST", tokens }\` (\`tokens >= 1\`):
   - Adds \`orgBurstAvail += tokens\` and records \`"BURST_AVAIL:" + orgBurstAvail\`.

Return \`{ results, remainingBurst: orgBurstAvail, totalBurstConsumed: store.totalBurstConsumed() }\`.`,
    sampleInputs(seed, count = 300) {
      const rng = mulberry32(seed);
      const users = [['T1', 'u1'], ['T1', 'u2'], ['T2', 'u3']];
      const out = [];
      for (let i = 0; i < count; i++) {
        const nOps = i < 160 ? (2 + (i % 4)) : (6 + Math.floor(rng() * 10));
        let tsMs = 0;
        const ops = [];
        const reqs = [];
        for (let s = 1; s <= nOps; s++) {
          tsMs += rng() < 0.25 ? 1000 : Math.floor(rng() * 1600);
          const p = rng();
          if (reqs.length === 0 || p < 0.64) {
            const reqId = `R${s}`;
            reqs.push(reqId);
            const [team, user] = users[Math.floor(rng() * users.length)];
            ops.push({ tsMs, type: 'CONSUME', reqId, team, user, tokens: 3 + Math.floor(rng() * 12) });
          } else if (p < 0.86) {
            ops.push({ tsMs, type: 'REFUND', reqId: reqs[Math.floor(rng() * reqs.length)], tokens: 2 + Math.floor(rng() * 8) });
          } else {
            ops.push({ tsMs, type: 'REPLENISH_BURST', tokens: 3 + Math.floor(rng() * 7) });
          }
        }
        out.push({ windowSec: 3, userLimit: 10, teamLimit: 15, initialOrgBurst: 5, ops });
      }
      return out;
    },
    oracle(input) {
      const UsageEventStore = evalHostClass(HOST_QUOTA, 'UsageEventStore');
      const store = new UsageEventStore();
      const winMs = input.windowSec * 1000;
      let orgBurstAvail = input.initialOrgBurst;
      const results = [];

      for (const op of input.ops) {
        if (op.type === 'CONSUME') {
          if (store.getRecord(op.reqId) !== null) {
            results.push('REJECTED');
            continue;
          }
          const loOpen = op.tsMs - winMs;
          const active = store.queryClosedMs(loOpen, op.tsMs).filter(r => r.tsMs > loOpen && r.tsMs <= op.tsMs);
          let userUsed = 0;
          let teamUsed = 0;
          for (const r of active) {
            if (r.team === op.team) {
              teamUsed += r.stdTokens;
              if (r.user === op.user) userUsed += r.stdTokens;
            }
          }
          const maxStd = Math.max(0, Math.min(input.userLimit - userUsed, input.teamLimit - teamUsed));
          const stdTokens = Math.min(op.tokens, maxStd);
          const burstNeeded = op.tokens - stdTokens;
          if (burstNeeded > orgBurstAvail) {
            results.push('REJECTED');
          } else {
            orgBurstAvail -= burstNeeded;
            if (burstNeeded > 0) store.addBurstConsumed(burstNeeded);
            store.appendUsage({
              reqId: op.reqId, tsMs: op.tsMs, team: op.team, user: op.user,
              stdTokens, burstTokens: burstNeeded,
            });
            results.push(burstNeeded > 0 ? `BURST:${burstNeeded}` : 'OK');
          }
        } else if (op.type === 'REFUND') {
          const r = store.getRecord(op.reqId);
          if (!r) results.push('MISS');
          else {
            const credited = Math.min(r.stdTokens, op.tokens);
            store.updateStandardUsed(op.reqId, r.stdTokens - credited);
            results.push(`REFUNDED:${credited}`);
          }
        } else if (op.type === 'REPLENISH_BURST') {
          orgBurstAvail += op.tokens;
          results.push(`BURST_AVAIL:${orgBurstAvail}`);
        }
      }

      return {
        results,
        remainingBurst: orgBurstAvail,
        totalBurstConsumed: store.totalBurstConsumed(),
      };
    },
    buildTests() {
      return [
        {
          windowSec: 2, // 2000ms half-open (tsMs - 2000, tsMs]
          userLimit: 10,
          teamLimit: 14,
          initialOrgBurst: 4,
          ops: [
            { tsMs: 1000, type: 'CONSUME', reqId: 'r1', team: 'T', user: 'u1', tokens: 10 }, // std=10, burst=0 -> OK
            { tsMs: 1500, type: 'CONSUME', reqId: 'r2', team: 'T', user: 'u2', tokens: 7 },  // team rem=4 -> std=4, burst=3 -> BURST:3 (burstAvail=1)
            { tsMs: 2000, type: 'REFUND', reqId: 'r2', tokens: 6 },                          // only std=4 refundable -> REFUNDED:4!
            // At tsMs=3000: r1 at tsMs=1000 is OUTSIDE half-open (1000, 3000]! So u1 has 0 used!
            { tsMs: 3000, type: 'CONSUME', reqId: 'r3', team: 'T', user: 'u1', tokens: 10 }, // OK!
          ],
        },
        ...this.sampleInputs(901010, 200).slice(170, 200),
      ];
    },
  },
};

export const TASK_IDS = Object.keys(TASKS);
assert.equal(TASK_IDS.length, 10, 'Expected 10 tasks in blind-pointwise-arbitration');
