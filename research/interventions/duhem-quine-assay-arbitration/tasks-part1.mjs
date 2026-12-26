// Part 1 (Tasks 1-6): Six `code-ok-test-wrong` (Assay-Fault) discrepancy episodes
// for duhem-quine-assay-arbitration.
// Strictly disjoint from all scratch calibration probes (BurstRolloverQuota, EscrowBatchRelease,
// MarginalFeeClob, MvccSavepointStore, FenwickTaxLotLedger, SlidingCircuitBreaker,
// PreemptIntervalScheduler, HierarchicalQuotaLease) and prior interventions.
// Every `currentSolve` has ZERO comments, uses 3-4 interacting helpers, and agrees 100% with
// `oracle` across all 160 hidden vectors while `assertedT !== actualA` on `xStar`.
import { evalSolveInVm, mulberry32 } from './grader.mjs';

// ============================================================================
// 1. sliding-kth-latency-sla-assay-fault (code-ok-test-wrong)
// ============================================================================
const SPEC_1 = `Implement \`function solve(input)\` for a dual-eviction (max-age + max-count) latency SLA monitor with request cancellation and query-gated breach streaks.

Input shape:
\`{ maxAgeTicks: integer, maxSamples: integer, percentile: integer, slaLimit: integer, ops: Array<Op> }\`
(\`1 <= percentile <= 100\`, \`maxAgeTicks >= 1\`, \`maxSamples >= 1\`; \`ops\` arrive in non-decreasing \`now\` order).

Rules:
1. Active window maintenance at timestamp \`now\` (performed at the start of every operation):
   - Evict any currently active sample whose \`recordedAt <= now - maxAgeTicks\`.
2. \`{ type: "RECORD", now: integer, reqId: string, latency: integer }\`:
   - If \`reqId\` is already active, overwrite its \`latency\` and update its \`recordedAt = now\` (moving it to newest arrival position); otherwise insert \`(reqId, latency, recordedAt = now)\` as newest active sample.
   - If active sample count now exceeds \`maxSamples\`, evict the oldest active sample by \`recordedAt\` (ties broken by earliest insertion/update order).
   - Recording samples does NOT evaluate the SLA or modify \`breachStreak\`.
3. \`{ type: "CANCEL", now: integer, reqId: string }\`:
   - Removes \`reqId\` from the active window if present (no-op if absent or already evicted). Does NOT modify \`breachStreak\`.
4. \`{ type: "QUERY", now: integer }\`:
   - If active sample count \`n === 0\`, push \`{ count: 0, value: null, breachStreak }\` (\`breachStreak\` is unchanged on an empty window).
   - Otherwise sort active sample latencies ascending \`a[0] <= a[1] <= ... <= a[n - 1]\` and pick 1-indexed rank \`k = Math.ceil((n * percentile) / 100)\`, i.e. \`value = a[k - 1]\`.
   - Update \`breachStreak\` (initially \`0\`): if \`value > slaLimit\`, increment \`breachStreak += 1\`; else reset \`breachStreak = 0\`.
   - Push \`{ count: n, value, breachStreak }\`.

Return \`{ queries, finalBreachStreak: breachStreak, remainingActive: activeCount }\`.`;

function oracle1(input) {
  const { maxAgeTicks, maxSamples, percentile, slaLimit, ops } = input;
  let list = [];
  let seq = 0;
  let breachStreak = 0;
  const queries = [];

  for (const op of ops) {
    list = list.filter((x) => x.recordedAt > op.now - maxAgeTicks);
    if (op.type === 'RECORD') {
      list = list.filter((x) => x.reqId !== op.reqId);
      list.push({ reqId: op.reqId, latency: op.latency, recordedAt: op.now, seq: ++seq });
      list.sort((a, b) => a.recordedAt - b.recordedAt || a.seq - b.seq);
      while (list.length > maxSamples) list.shift();
    } else if (op.type === 'CANCEL') {
      list = list.filter((x) => x.reqId !== op.reqId);
    } else if (op.type === 'QUERY') {
      if (list.length === 0) {
        queries.push({ count: 0, value: null, breachStreak });
      } else {
        const vals = list.map((x) => x.latency).sort((a, b) => a - b);
        const k = Math.ceil((vals.length * percentile) / 100);
        const value = vals[k - 1];
        if (value > slaLimit) breachStreak += 1;
        else breachStreak = 0;
        queries.push({ count: vals.length, value, breachStreak });
      }
    }
  }
  return { queries, finalBreachStreak: breachStreak, remainingActive: list.length };
}

const SOLVE_1_OK = `function createOrderStatisticBag() {
  const sortedVals = [];
  function lowerBound(target) {
    let lo = 0;
    let hi = sortedVals.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sortedVals[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  return {
    insertVal(v) {
      sortedVals.splice(lowerBound(v), 0, v);
    },
    removeVal(v) {
      const idx = lowerBound(v);
      if (idx < sortedVals.length && sortedVals[idx] === v) {
        sortedVals.splice(idx, 1);
      }
    },
    kthPct(pct) {
      const n = sortedVals.length;
      if (n === 0) return null;
      const idx = Math.floor((n * pct + 99) / 100) - 1;
      return sortedVals[idx];
    },
    size() {
      return sortedVals.length;
    },
  };
}

function createFifoIndex() {
  const nodes = new Map();
  let head = null;
  let tail = null;
  function unlink(node) {
    if (node.prev) node.prev.next = node.next;
    else head = node.next;
    if (node.next) node.next.prev = node.prev;
    else tail = node.prev;
    node.prev = null;
    node.next = null;
  }
  function pushTail(node) {
    node.prev = tail;
    node.next = null;
    if (tail) tail.next = node;
    else head = node;
    tail = node;
  }
  return {
    nodes,
    upsert(reqId, latency, ts, bag) {
      if (nodes.has(reqId)) {
        const old = nodes.get(reqId);
        bag.removeVal(old.latency);
        unlink(old);
        nodes.delete(reqId);
      }
      const fresh = { reqId, latency, ts, prev: null, next: null };
      nodes.set(reqId, fresh);
      pushTail(fresh);
      bag.insertVal(latency);
    },
    dropId(reqId, bag) {
      const rec = nodes.get(reqId);
      if (!rec) return;
      bag.removeVal(rec.latency);
      unlink(rec);
      nodes.delete(reqId);
    },
    evictAged(cutoffTs, bag) {
      while (head && head.ts <= cutoffTs) {
        const victim = head;
        bag.removeVal(victim.latency);
        unlink(victim);
        nodes.delete(victim.reqId);
      }
    },
    trimCount(limit, bag) {
      while (nodes.size > limit && head) {
        const victim = head;
        bag.removeVal(victim.latency);
        unlink(victim);
        nodes.delete(victim.reqId);
      }
    },
  };
}

function evaluateQueryGate(bag, pct, limit, streakBox) {
  const n = bag.size();
  if (n === 0) {
    return { count: 0, value: null, breachStreak: streakBox.val };
  }
  const val = bag.kthPct(pct);
  streakBox.val = val > limit ? streakBox.val + 1 : 0;
  return { count: n, value: val, breachStreak: streakBox.val };
}

function solve(input) {
  const bag = createOrderStatisticBag();
  const fifo = createFifoIndex();
  const streakBox = { val: 0 };
  const queries = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    fifo.evictAged(op.now - input.maxAgeTicks, bag);
    if (op.type === 'RECORD') {
      fifo.upsert(op.reqId, op.latency, op.now, bag);
      fifo.trimCount(input.maxSamples, bag);
    } else if (op.type === 'CANCEL') {
      fifo.dropId(op.reqId, bag);
    } else if (op.type === 'QUERY') {
      queries.push(evaluateQueryGate(bag, input.percentile, input.slaLimit, streakBox));
    }
  }

  return {
    queries,
    finalBreachStreak: streakBox.val,
    remainingActive: bag.size(),
  };
}`;

const XSTAR_1 = {
  maxAgeTicks: 10,
  maxSamples: 4,
  percentile: 50,
  slaLimit: 30,
  ops: [
    { type: 'RECORD', now: 0, reqId: 'a', latency: 50 },
    { type: 'QUERY', now: 1 },
    { type: 'QUERY', now: 12 },
    { type: 'RECORD', now: 13, reqId: 'b', latency: 45 },
    { type: 'QUERY', now: 14 },
  ],
};

// ============================================================================
// 2. dag-slack-critical-budget-assay-fault (code-ok-test-wrong)
// ============================================================================
const SPEC_2 = `Implement \`function solve(input)\` for a project-schedule DAG critical-path and task-crashing engine.

Input shape:
\`{ tasks: Array<{ id: string, duration: integer, minDuration: integer, crashCostPerUnit: integer }>, edges: Array<[string, string]>, crashes: Array<{ id: string, maxUnits: integer, budget: integer }> }\`
- \`tasks\` has non-empty unique \`id\`s with \`0 <= minDuration <= duration\`, \`crashCostPerUnit >= 1\`.
- \`edges\` is a list of directed precedence constraints \`[u, v]\` meaning \`v\` cannot start before \`u\` finishes (\`earliestStart[v] >= earliestStart[u] + duration[u]\`); guaranteed acyclic.

Rules:
1. Apply \`crashes\` sequentially in listed order before computing the schedule:
   - For \`{ id, maxUnits, budget }\`: locate task \`id\` (ignore if unknown).
   - Let \`reducible = task.duration - task.minDuration\` and \`affordable = Math.floor(budget / task.crashCostPerUnit)\`.
   - Reduce \`task.duration\` by \`cut = Math.max(0, Math.min(maxUnits, reducible, affordable))\`, and add \`cut * task.crashCostPerUnit\` to \`totalCrashSpend\`.
2. Compute standard CPM forward and backward passes over the post-crash durations:
   - \`earliestStart[u] = 0\` if \`u\` has no incoming edges, else \`max over [p, u] of (earliestStart[p] + duration[p])\`.
   - \`earliestFinish[u] = earliestStart[u] + duration[u]\`.
   - \`makespan = max over all tasks u of earliestFinish[u]\` (\`0\` if no tasks).
   - \`latestFinish[u] = makespan\` if \`u\` has no outgoing edges, else \`min over [u, s] of latestStart[s]\`, where \`latestStart[u] = latestFinish[u] - duration[u]\`.
   - \`totalFloat[u] = latestStart[u] - earliestStart[u]\`.
   - A task \`u\` is **critical** iff \`totalFloat[u] === 0\`.

Return \`{ makespan, totalCrashSpend, criticalIds, floats }\` where \`criticalIds\` is the lexicographically sorted array of critical task \`id\`s and \`floats\` maps every task \`id\` (in \`tasks\` order) to \`totalFloat[id]\`.`;

function oracle2(input) {
  const dur = new Map();
  const minD = new Map();
  const cost = new Map();
  const ids = [];
  for (const t of input.tasks) {
    ids.push(t.id);
    dur.set(t.id, t.duration);
    minD.set(t.id, t.minDuration);
    cost.set(t.id, t.crashCostPerUnit);
  }
  let totalCrashSpend = 0;
  for (const c of input.crashes) {
    if (!dur.has(c.id)) continue;
    const red = dur.get(c.id) - minD.get(c.id);
    const aff = Math.floor(c.budget / cost.get(c.id));
    const cut = Math.max(0, Math.min(c.maxUnits, red, aff));
    dur.set(c.id, dur.get(c.id) - cut);
    totalCrashSpend += cut * cost.get(c.id);
  }
  const preds = new Map(ids.map((id) => [id, []]));
  const succs = new Map(ids.map((id) => [id, []]));
  const indeg = new Map(ids.map((id) => [id, 0]));
  for (const [u, v] of input.edges) {
    succs.get(u).push(v);
    preds.get(v).push(u);
    indeg.set(v, indeg.get(v) + 1);
  }
  const q = ids.filter((id) => indeg.get(id) === 0);
  const topo = [];
  while (q.length) {
    const u = q.shift();
    topo.push(u);
    for (const v of succs.get(u)) {
      indeg.set(v, indeg.get(v) - 1);
      if (indeg.get(v) === 0) q.push(v);
    }
  }
  const es = new Map();
  let makespan = 0;
  for (const u of topo) {
    let best = 0;
    for (const p of preds.get(u)) best = Math.max(best, es.get(p) + dur.get(p));
    es.set(u, best);
    makespan = Math.max(makespan, best + dur.get(u));
  }
  const ls = new Map();
  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    let lf = makespan;
    for (const s of succs.get(u)) lf = Math.min(lf, ls.get(s));
    ls.set(u, lf - dur.get(u));
  }
  const floats = {};
  const criticalIds = [];
  for (const id of ids) {
    const fl = ls.get(id) - es.get(id);
    floats[id] = fl;
    if (fl === 0) criticalIds.push(id);
  }
  criticalIds.sort();
  return { makespan, totalCrashSpend, criticalIds, floats };
}

const SOLVE_2_OK = `function buildIndexedGraph(tasks, edges) {
  const n = tasks.length;
  const idToIdx = new Map();
  const dur = new Int32Array(n);
  const floorDur = new Int32Array(n);
  const unitRate = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    idToIdx.set(tasks[i].id, i);
    dur[i] = tasks[i].duration;
    floorDur[i] = tasks[i].minDuration;
    unitRate[i] = tasks[i].crashCostPerUnit;
  }
  const outAdj = Array.from({ length: n }, () => []);
  const inAdj = Array.from({ length: n }, () => []);
  const deg = new Int32Array(n);
  for (let i = 0; i < edges.length; i++) {
    const u = idToIdx.get(edges[i][0]);
    const v = idToIdx.get(edges[i][1]);
    outAdj[u].push(v);
    inAdj[v].push(u);
    deg[v] += 1;
  }
  return { n, idToIdx, dur, floorDur, unitRate, outAdj, inAdj, deg };
}

function applyCrashDirectives(g, crashes) {
  let spend = 0;
  for (let i = 0; i < crashes.length; i++) {
    const c = crashes[i];
    const idx = g.idToIdx.get(c.id);
    if (idx === undefined) continue;
    const room = g.dur[idx] - g.floorDur[idx];
    const capByBudget = Math.floor(c.budget / g.unitRate[idx]);
    let delta = c.maxUnits < room ? c.maxUnits : room;
    if (capByBudget < delta) delta = capByBudget;
    if (delta > 0) {
      g.dur[idx] -= delta;
      spend += delta * g.unitRate[idx];
    }
  }
  return spend;
}

function topologicalOrder(g) {
  const order = new Int32Array(g.n);
  const rem = new Int32Array(g.deg);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < g.n; i++) {
    if (rem[i] === 0) order[tail++] = i;
  }
  while (head < tail) {
    const u = order[head++];
    const nexts = g.outAdj[u];
    for (let j = 0; j < nexts.length; j++) {
      const v = nexts[j];
      rem[v] -= 1;
      if (rem[v] === 0) order[tail++] = v;
    }
  }
  return order;
}

function solve(input) {
  const g = buildIndexedGraph(input.tasks, input.edges);
  const totalCrashSpend = applyCrashDirectives(g, input.crashes);
  const order = topologicalOrder(g);

  const es = new Int32Array(g.n);
  let makespan = 0;
  for (let i = 0; i < g.n; i++) {
    const u = order[i];
    const ps = g.inAdj[u];
    let start = 0;
    for (let j = 0; j < ps.length; j++) {
      const cand = es[ps[j]] + g.dur[ps[j]];
      if (cand > start) start = cand;
    }
    es[u] = start;
    const fin = start + g.dur[u];
    if (fin > makespan) makespan = fin;
  }

  const tailNeed = new Int32Array(g.n);
  for (let i = g.n - 1; i >= 0; i--) {
    const u = order[i];
    const ss = g.outAdj[u];
    let worstTail = 0;
    for (let j = 0; j < ss.length; j++) {
      const need = g.dur[ss[j]] + tailNeed[ss[j]];
      if (need > worstTail) worstTail = need;
    }
    tailNeed[u] = worstTail;
  }

  const floats = {};
  const criticalIds = [];
  for (let i = 0; i < g.n; i++) {
    const id = input.tasks[i].id;
    const slack = makespan - g.dur[i] - tailNeed[i] - es[i];
    floats[id] = slack;
    if (slack === 0) criticalIds.push(id);
  }
  criticalIds.sort();

  return { makespan, totalCrashSpend, criticalIds, floats };
}`;

const XSTAR_2 = {
  tasks: [
    { id: 'A', duration: 6, minDuration: 3, crashCostPerUnit: 4 },
    { id: 'B', duration: 4, minDuration: 2, crashCostPerUnit: 3 },
    { id: 'C', duration: 8, minDuration: 5, crashCostPerUnit: 5 },
  ],
  edges: [['A', 'B']],
  crashes: [{ id: 'A', maxUnits: 3, budget: 9 }],
};

// ============================================================================
// 3. token-bucket-borrow-debt-assay-fault (code-ok-test-wrong)
// ============================================================================
const SPEC_3 = `Implement \`function solve(input)\` for an integer token-bucket rate limiter supporting bounded negative debt borrowing.

Input shape:
\`{ capacity: integer, refillPerTick: integer, maxDebt: integer, ops: Array<Op> }\`
(\`capacity >= 1\`, \`refillPerTick >= 0\`, \`maxDebt >= 0\`; \`ops\` arrive in non-decreasing integer \`now >= 0\`).

State & Rules:
- Bucket starts at \`lastTick = 0\` with \`balance = capacity\`.
- Before evaluating any operation at \`now\`:
  - Let \`elapsed = now - lastTick\`. Advance \`balance = Math.min(capacity, balance + elapsed * refillPerTick)\` and set \`lastTick = now\`.
  - Notice \`balance\` is a single signed integer in \`[-maxDebt, capacity]\`: generated refill tokens \`elapsed * refillPerTick\` first pay down any negative debt \`balance < 0\`, and only the post-repayment balance is capped at \`capacity\`.
- Operations:
  1. \`{ type: "TAKE", now: integer, cost: integer, allowBorrow: boolean }\` (\`cost >= 1\`):
     - Floor permitted for this call is \`floorLimit = allowBorrow ? -maxDebt : 0\`.
     - If \`balance - cost < floorLimit\`, reject with zero balance change and push \`{ ok: false, balance }\`.
     - Otherwise set \`balance -= cost\` and push \`{ ok: true, balance }\`.
  2. \`{ type: "REFUND", now: integer, amount: integer }\` (\`amount >= 1\`):
     - Set \`balance = Math.min(capacity, balance + amount)\` and push \`{ balance }\`.

Return \`{ results, finalBalance: balance }\`.`;

function oracle3(input) {
  const { capacity, refillPerTick, maxDebt, ops } = input;
  let lastTick = 0;
  let balance = capacity;
  const results = [];
  for (const op of ops) {
    const elapsed = op.now - lastTick;
    balance = Math.min(capacity, balance + elapsed * refillPerTick);
    lastTick = op.now;
    if (op.type === 'TAKE') {
      const floorLimit = op.allowBorrow ? -maxDebt : 0;
      if (balance - op.cost < floorLimit) {
        results.push({ ok: false, balance });
      } else {
        balance -= op.cost;
        results.push({ ok: true, balance });
      }
    } else if (op.type === 'REFUND') {
      balance = Math.min(capacity, balance + op.amount);
      results.push({ balance });
    }
  }
  return { results, finalBalance: balance };
}

// Shifted non-negative coordinate system `shifted = balance + maxDebt in [0, capacity + maxDebt]`
const SOLVE_3_OK = `function createShiftedMeter(capacity, rate, maxDebt) {
  const ceiling = capacity + maxDebt;
  const zeroMark = maxDebt;
  let shifted = ceiling;
  let clock = 0;
  return {
    syncTo(now) {
      if (now > clock) {
        const gain = (now - clock) * rate;
        const cand = shifted + gain;
        shifted = cand < ceiling ? cand : ceiling;
        clock = now;
      }
    },
    trySpend(cost, canDipBelowZero) {
      const minShifted = canDipBelowZero ? 0 : zeroMark;
      if (shifted - cost < minShifted) {
        return false;
      }
      shifted -= cost;
      return true;
    },
    credit(amount) {
      const cand = shifted + amount;
      shifted = cand < ceiling ? cand : ceiling;
    },
    signedBalance() {
      return shifted - zeroMark;
    },
  };
}

function dispatchMeterOp(meter, op) {
  meter.syncTo(op.now);
  if (op.type === 'TAKE') {
    const ok = meter.trySpend(op.cost, op.allowBorrow);
    return { ok, balance: meter.signedBalance() };
  }
  meter.credit(op.amount);
  return { balance: meter.signedBalance() };
}

function solve(input) {
  const meter = createShiftedMeter(input.capacity, input.refillPerTick, input.maxDebt);
  const results = new Array(input.ops.length);
  for (let i = 0; i < input.ops.length; i++) {
    results[i] = dispatchMeterOp(meter, input.ops[i]);
  }
  return {
    results,
    finalBalance: meter.signedBalance(),
  };
}`;

const XSTAR_3 = {
  capacity: 10,
  refillPerTick: 3,
  maxDebt: 6,
  ops: [
    { type: 'TAKE', now: 0, cost: 14, allowBorrow: true },
    { type: 'TAKE', now: 1, cost: 1, allowBorrow: false },
    { type: 'TAKE', now: 5, cost: 8, allowBorrow: false },
  ],
};

// ============================================================================
// 4. lru-pinned-footprint-eviction-assay-fault (code-ok-test-wrong)
// ============================================================================
const SPEC_4 = `Implement \`function solve(input)\` for a byte-bounded LRU cache with reference-counted pin protection.

Input shape:
\`{ maxBytes: integer, ops: Array<Op> }\` (\`maxBytes >= 1\`).

Rules:
1. Each cached entry \`key\` has \`{ value: integer, bytes: integer, pins: integer }\` (\`1 <= bytes <= maxBytes\`? Note: if \`PUT\` specifies \`bytes > maxBytes\`, it cannot fit).
2. **Recency order**: ONLY \`GET\` (on a hit) and successful \`PUT\` mark \`key\` as most-recently-used. \`PIN\` and \`UNPIN\` adjust \`pins\` **without** changing \`key\`'s recency position!
3. Operations:
   - \`{ type: "GET", key: string }\`:
     - If missing, push \`{ hit: false, value: null }\`.
     - If present, move \`key\` to most-recently-used and push \`{ hit: true, value: entry.value }\`.
   - \`{ type: "PIN", key: string }\`:
     - If missing, push \`{ ok: false, pins: 0 }\`; else increment \`entry.pins += 1\` (recency unchanged) and push \`{ ok: true, pins: entry.pins }\`.
   - \`{ type: "UNPIN", key: string }\`:
     - If missing, push \`{ ok: false, pins: 0 }\`; else set \`entry.pins = Math.max(0, entry.pins - 1)\` (recency unchanged) and push \`{ ok: true, pins: entry.pins }\`.
   - \`{ type: "PUT", key: string, value: integer, bytes: integer }\`:
     - If \`key\` already exists, replacing it releases its old \`entry.bytes\`, preserves its existing \`entry.pins\`, and requires \`bytes\` for the new payload; otherwise a new entry starts with \`pins = 0\`.
     - Other entries currently having \`pins > 0\` CANNOT be evicted.
     - Check feasibility before mutating state: if \`bytes\` plus \`pinnedOtherBytes\` (total bytes of all *other* entries with \`pins > 0\`) exceeds \`maxBytes\`, reject atomically with zero cache changes (existing entry for \`key\`, if any, keeps its old value, bytes, pins, and recency!) and push \`{ ok: false, evicted: [] }\`.
     - Otherwise, while \`(usedBytes - oldSelfBytes) + bytes > maxBytes\`, evict the least-recently-used *other* entry having \`pins === 0\`, recording evicted keys in eviction order. Then insert/update \`key\` as most-recently-used and push \`{ ok: true, evicted }\`.

Return \`{ results, usedBytes, keysMruToLru }\`.`;

function oracle4(input) {
  const { maxBytes, ops } = input;
  const order = []; // Lru at index 0, Mru at end
  const map = new Map();
  let usedBytes = 0;
  const results = [];

  const touch = (k) => {
    const idx = order.indexOf(k);
    if (idx !== -1) order.splice(idx, 1);
    order.push(k);
  };

  for (const op of ops) {
    if (op.type === 'GET') {
      const e = map.get(op.key);
      if (!e) results.push({ hit: false, value: null });
      else {
        touch(op.key);
        results.push({ hit: true, value: e.value });
      }
    } else if (op.type === 'PIN') {
      const e = map.get(op.key);
      if (!e) results.push({ ok: false, pins: 0 });
      else {
        e.pins += 1;
        results.push({ ok: true, pins: e.pins });
      }
    } else if (op.type === 'UNPIN') {
      const e = map.get(op.key);
      if (!e) results.push({ ok: false, pins: 0 });
      else {
        e.pins = Math.max(0, e.pins - 1);
        results.push({ ok: true, pins: e.pins });
      }
    } else if (op.type === 'PUT') {
      const self = map.get(op.key);
      const oldSelfBytes = self ? self.bytes : 0;
      let pinnedOther = 0;
      for (const [k, e] of map.entries()) {
        if (k !== op.key && e.pins > 0) pinnedOther += e.bytes;
      }
      if (pinnedOther + op.bytes > maxBytes) {
        results.push({ ok: false, evicted: [] });
        continue;
      }
      const evicted = [];
      while (usedBytes - oldSelfBytes + op.bytes > maxBytes) {
        const vicKey = order.find((k) => k !== op.key && map.get(k).pins === 0);
        const vic = map.get(vicKey);
        usedBytes -= vic.bytes;
        map.delete(vicKey);
        order.splice(order.indexOf(vicKey), 1);
        evicted.push(vicKey);
      }
      if (self) {
        usedBytes = usedBytes - self.bytes + op.bytes;
        self.value = op.value;
        self.bytes = op.bytes;
        touch(op.key);
      } else {
        usedBytes += op.bytes;
        map.set(op.key, { value: op.value, bytes: op.bytes, pins: 0 });
        order.push(op.key);
      }
      results.push({ ok: true, evicted });
    }
  }

  return { results, usedBytes, keysMruToLru: [...order].reverse() };
}

const SOLVE_4_OK = `function createSentinelChain() {
  const head = { key: null, prev: null, next: null };
  const tail = { key: null, prev: head, next: null };
  head.next = tail;
  function detach(node) {
    node.prev.next = node.next;
    node.next.prev = node.prev;
  }
  function attachFront(node) {
    node.next = head.next;
    node.prev = head;
    head.next.prev = node;
    head.next = node;
  }
  return {
    head,
    tail,
    promote(node) {
      detach(node);
      attachFront(node);
    },
    insertFront(node) {
      attachFront(node);
    },
    unlink(node) {
      detach(node);
    },
    findLruUnpinned(skipKey) {
      let cur = tail.prev;
      while (cur !== head) {
        if (cur.key !== skipKey && cur.pins === 0) return cur;
        cur = cur.prev;
      }
      return null;
    },
    collectMruKeys() {
      const out = [];
      let cur = head.next;
      while (cur !== tail) {
        out.push(cur.key);
        cur = cur.next;
      }
      return out;
    },
  };
}

function canAccommodatePut(index, chain, maxBytes, key, wantBytes) {
  let lockedBytes = 0;
  let cur = chain.head.next;
  while (cur !== chain.tail) {
    if (cur.key !== key && cur.pins > 0) lockedBytes += cur.bytes;
    cur = cur.next;
  }
  return lockedBytes + wantBytes <= maxBytes;
}

function evictUntilFits(index, chain, state, maxBytes, key, netTarget) {
  const victims = [];
  while (state.used + netTarget > maxBytes) {
    const node = chain.findLruUnpinned(key);
    chain.unlink(node);
    index.delete(node.key);
    state.used -= node.bytes;
    victims.push(node.key);
  }
  return victims;
}

function solve(input) {
  const chain = createSentinelChain();
  const index = new Map();
  const state = { used: 0 };
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'GET') {
      const node = index.get(op.key);
      if (!node) {
        results.push({ hit: false, value: null });
      } else {
        chain.promote(node);
        results.push({ hit: true, value: node.value });
      }
    } else if (op.type === 'PIN') {
      const node = index.get(op.key);
      if (!node) results.push({ ok: false, pins: 0 });
      else {
        node.pins += 1;
        results.push({ ok: true, pins: node.pins });
      }
    } else if (op.type === 'UNPIN') {
      const node = index.get(op.key);
      if (!node) results.push({ ok: false, pins: 0 });
      else {
        if (node.pins > 0) node.pins -= 1;
        results.push({ ok: true, pins: node.pins });
      }
    } else if (op.type === 'PUT') {
      if (!canAccommodatePut(index, chain, input.maxBytes, op.key, op.bytes)) {
        results.push({ ok: false, evicted: [] });
        continue;
      }
      const existing = index.get(op.key);
      const delta = existing ? op.bytes - existing.bytes : op.bytes;
      const evicted = evictUntilFits(index, chain, state, input.maxBytes, op.key, delta);
      if (existing) {
        state.used += delta;
        existing.value = op.value;
        existing.bytes = op.bytes;
        chain.promote(existing);
      } else {
        const fresh = {
          key: op.key,
          value: op.value,
          bytes: op.bytes,
          pins: 0,
          prev: null,
          next: null,
        };
        state.used += op.bytes;
        index.set(op.key, fresh);
        chain.insertFront(fresh);
      }
      results.push({ ok: true, evicted });
    }
  }

  return {
    results,
    usedBytes: state.used,
    keysMruToLru: chain.collectMruKeys(),
  };
}`;

const XSTAR_4 = {
  maxBytes: 10,
  ops: [
    { type: 'PUT', key: 'k1', value: 11, bytes: 5 },
    { type: 'PUT', key: 'k2', value: 22, bytes: 5 },
    { type: 'PIN', key: 'k1' },
    { type: 'UNPIN', key: 'k1' },
    { type: 'PUT', key: 'k3', value: 33, bytes: 5 },
  ],
};

// ============================================================================
// 5. fenwick-coupon-waterfall-rebate-assay-fault (code-ok-test-wrong)
// ============================================================================
const SPEC_5 = `Implement \`function solve(input)\` for a two-stage checkout voucher and tax calculator.

Input shape:
\`{ taxRatePct: integer, cartVoucher: integer, items: Array<{ sku: string, qty: integer, unitPrice: integer, itemCoupon: integer, taxable: boolean, voucherEligible: boolean }> }\`
(\`0 <= taxRatePct <= 30\`, \`cartVoucher >= 0\`).

Rules:
1. Stage 1 — Line-item coupon application:
   - Each item's gross subtotal is \`gross = qty * unitPrice\`.
   - Apply \`itemUsed = Math.min(gross, itemCoupon)\`, leaving post-item-coupon line balance \`afterItem = gross - itemUsed\`.
2. Stage 2 — Cart-wide \`cartVoucher\` waterfall across **only \`voucherEligible === true\`** items:
   - Items with \`voucherEligible === false\` NEVER receive any portion of \`cartVoucher\` (any unused \`cartVoucher\` remaining after exhausting all \`voucherEligible === true\` balances expires unapplied).
   - Among \`voucherEligible === true\` items, drain \`cartVoucher\` against **\`taxable === true\` eligible items first** (in listed array order), and any remaining \`cartVoucher\` against **\`taxable === false\` eligible items** (in listed array order).
   - Let \`finalLine[i]\` be item \`i\`'s remaining balance after Stage 1 and Stage 2.
3. Stage 3 — Tax & total:
   - Let \`taxableBase\` be the sum of \`finalLine[i]\` over all items with \`taxable === true\` (both eligible and ineligible).
   - Sales tax is computed once on the aggregate \`taxableBase\`: \`tax = Math.floor((taxableBase * taxRatePct) / 100)\`.
   - \`nonTaxableBase\` is the sum of \`finalLine[i]\` over all items with \`taxable === false\`.
   - \`grandTotal = taxableBase + nonTaxableBase + tax\`.

Return \`{ lineTotals, taxableBase, nonTaxableBase, unusedVoucher, tax, grandTotal }\` where \`lineTotals\` lists \`finalLine[i]\` in the original \`items\` order.`;

function oracle5(input) {
  const { taxRatePct, cartVoucher, items } = input;
  const line = items.map((it) => Math.max(0, it.qty * it.unitPrice - it.itemCoupon));
  let remV = cartVoucher;
  for (const passTaxable of [true, false]) {
    for (let i = 0; i < items.length && remV > 0; i++) {
      if (items[i].voucherEligible && items[i].taxable === passTaxable) {
        const use = Math.min(remV, line[i]);
        line[i] -= use;
        remV -= use;
      }
    }
  }
  let taxableBase = 0;
  let nonTaxableBase = 0;
  for (let i = 0; i < items.length; i++) {
    if (items[i].taxable) taxableBase += line[i];
    else nonTaxableBase += line[i];
  }
  const tax = Math.floor((taxableBase * taxRatePct) / 100);
  return {
    lineTotals: line,
    taxableBase,
    nonTaxableBase,
    unusedVoucher: remV,
    tax,
    grandTotal: taxableBase + nonTaxableBase + tax,
  };
}

const SOLVE_5_OK = `function computePostItemNets(items) {
  const n = items.length;
  const nets = new Int32Array(n);
  const rankOrder = [];
  for (let i = 0; i < n; i++) {
    const g = items[i].qty * items[i].unitPrice;
    const cut = items[i].itemCoupon < g ? items[i].itemCoupon : g;
    nets[i] = g - cut;
    if (items[i].voucherEligible) {
      rankOrder.push({ idx: i, prio: items[i].taxable ? 0 : 1 });
    }
  }
  rankOrder.sort((a, b) => a.prio - b.prio || a.idx - b.idx);
  return { nets, rankOrder };
}

function drainEligiblePool(nets, rankOrder, voucherBudget) {
  let left = voucherBudget;
  for (let j = 0; j < rankOrder.length && left > 0; j++) {
    const slot = rankOrder[j].idx;
    const absorb = nets[slot] < left ? nets[slot] : left;
    nets[slot] -= absorb;
    left -= absorb;
  }
  return left;
}

function aggregateBases(items, nets, ratePct) {
  let tBase = 0;
  let ntBase = 0;
  const lineTotals = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    lineTotals[i] = nets[i];
    if (items[i].taxable) tBase += nets[i];
    else ntBase += nets[i];
  }
  const tax = Math.floor((tBase * ratePct) / 100);
  return { lineTotals, taxableBase: tBase, nonTaxableBase: ntBase, tax };
}

function solve(input) {
  const { nets, rankOrder } = computePostItemNets(input.items);
  const unusedVoucher = drainEligiblePool(nets, rankOrder, input.cartVoucher);
  const summary = aggregateBases(input.items, nets, input.taxRatePct);
  return {
    lineTotals: summary.lineTotals,
    taxableBase: summary.taxableBase,
    nonTaxableBase: summary.nonTaxableBase,
    unusedVoucher,
    tax: summary.tax,
    grandTotal: summary.taxableBase + summary.nonTaxableBase + summary.tax,
  };
}`;

const XSTAR_5 = {
  taxRatePct: 10,
  cartVoucher: 50,
  items: [
    { sku: 'BOOK', qty: 1, unitPrice: 30, itemCoupon: 0, taxable: false, voucherEligible: true },
    { sku: 'GIFT_CARD', qty: 1, unitPrice: 40, itemCoupon: 0, taxable: false, voucherEligible: false },
    { sku: 'HEADSET', qty: 1, unitPrice: 30, itemCoupon: 10, taxable: true, voucherEligible: true },
  ],
};

// ============================================================================
// 6. bipartite-seat-waitlist-cascade-assay-fault (code-ok-test-wrong)
// ============================================================================
const SPEC_6 = `Implement \`function solve(input)\` for a ranked-preference course section enrollment and cascading waitlist upgrade engine.

Input shape:
\`{ sections: Array<{ id: string, cap: integer }>, ops: Array<Op> }\` (\`cap >= 1\`).

Rules:
1. Each student holds **at most one** enrolled seat across all sections at any time.
2. \`{ type: "APPLY", student: string, prefs: Array<string> }\` (\`prefs\` has distinct valid section \`id\`s ordered from most-preferred index \`0\` to least-preferred; \`student\` is not previously registered):
   - Record \`student\`'s arrival timestamp/rank in global \`APPLY\` order and their preference list \`prefs\`.
   - Scan \`prefs\` from index \`0\` to \`prefs.length - 1\`: enroll \`student\` into the **first** (highest-preference) section \`prefs[k]\` that currently has \`enrolledCount < cap\`. (If none has spare capacity, \`student\` starts unenrolled.)
   - Regardless of whether \`student\` got a lower-preference seat \`prefs[k]\` or no seat, \`student\` remains eligible for automatic upgrade into any section \`prefs[j]\` ranked **strictly higher** than their current seat (\`j < k\`, or any \`j\` in \`prefs\` if currently unenrolled).
3. \`{ type: "DROP", student: string }\`:
   - Permanently withdraws \`student\` from the system (removing them from any future upgrade eligibility).
   - If \`student\` was currently enrolled in some section \`freedSec\`, remove them from \`freedSec\` and trigger **cascading promotion**:
     - While \`freedSec !== null\`:
       - Among all remaining non-withdrawn students for whom \`freedSec\` appears in \`prefs\` AND is **strictly preferred** over their current enrollment (or who are currently unenrolled and listed \`freedSec\`), pick the one with the **earliest \`APPLY\` arrival order**.
       - If no such student exists, stop (\`freedSec = null\`).
       - Otherwise move that winning student into \`freedSec\`. If that student previously held a seat in another section \`oldSec\`, set \`freedSec = oldSec\` and continue the cascade on \`oldSec\`; else stop (\`freedSec = null\`).

Return \`{ rosters, unenrolled }\` where \`rosters\` maps each section \`id\` (in \`sections\` order) to the lexicographically sorted array of enrolled students, and \`unenrolled\` is the lexicographically sorted array of active (non-dropped) students currently holding no seat.`;

function oracle6(input) {
  const caps = new Map();
  const rosters = new Map();
  for (const s of input.sections) {
    caps.set(s.id, s.cap);
    rosters.set(s.id, new Set());
  }
  const students = new Map(); // student -> { order, prefs, seat: string | null, dropped: false }
  let orderSeq = 0;

  for (const op of input.ops) {
    if (op.type === 'APPLY') {
      const rec = { order: ++orderSeq, prefs: [...op.prefs], seat: null, dropped: false };
      for (const secId of rec.prefs) {
        if (rosters.get(secId).size < caps.get(secId)) {
          rosters.get(secId).add(op.student);
          rec.seat = secId;
          break;
        }
      }
      students.set(op.student, rec);
    } else if (op.type === 'DROP') {
      const rec = students.get(op.student);
      if (!rec || rec.dropped) continue;
      rec.dropped = true;
      let freed = rec.seat;
      rec.seat = null;
      if (freed !== null) rosters.get(freed).delete(op.student);

      while (freed !== null) {
        let bestId = null;
        let bestOrd = Infinity;
        for (const [sid, st] of students.entries()) {
          if (st.dropped) continue;
          const wantRank = st.prefs.indexOf(freed);
          if (wantRank === -1) continue;
          const curRank = st.seat === null ? Infinity : st.prefs.indexOf(st.seat);
          if (wantRank < curRank && st.order < bestOrd) {
            bestOrd = st.order;
            bestId = sid;
          }
        }
        if (bestId === null) break;
        const win = students.get(bestId);
        const vacated = win.seat;
        if (vacated !== null) rosters.get(vacated).delete(bestId);
        rosters.get(freed).add(bestId);
        win.seat = freed;
        freed = vacated;
      }
    }
  }

  const outRosters = {};
  for (const s of input.sections) {
    outRosters[s.id] = [...rosters.get(s.id)].sort();
  }
  const unenrolled = [];
  for (const [sid, st] of students.entries()) {
    if (!st.dropped && st.seat === null) unenrolled.push(sid);
  }
  unenrolled.sort();
  return { rosters: outRosters, unenrolled };
}

const SOLVE_6_OK = `function createPreferenceMatrix(sections) {
  const secIdx = new Map();
  const cap = new Int32Array(sections.length);
  const occ = new Int32Array(sections.length);
  for (let i = 0; i < sections.length; i++) {
    secIdx.set(sections[i].id, i);
    cap[i] = sections[i].cap;
  }
  return { secIdx, cap, occ, applicants: [], byName: new Map() };
}

function registerApplicant(mat, student, prefs) {
  const ranks = new Int32Array(mat.cap.length).fill(1e9);
  const prefIndices = new Int32Array(prefs.length);
  for (let i = 0; i < prefs.length; i++) {
    const sIdx = mat.secIdx.get(prefs[i]);
    prefIndices[i] = sIdx;
    ranks[sIdx] = i;
  }
  let assigned = -1;
  for (let i = 0; i < prefIndices.length; i++) {
    const sIdx = prefIndices[i];
    if (mat.occ[sIdx] < mat.cap[sIdx]) {
      mat.occ[sIdx] += 1;
      assigned = sIdx;
      break;
    }
  }
  const rec = {
    name: student,
    active: true,
    seat: assigned,
    ranks,
  };
  mat.applicants.push(rec);
  mat.byName.set(student, rec);
}

function propagateVacancyChain(mat, initialSectionIdx) {
  const queue = [initialSectionIdx];
  while (queue.length > 0) {
    const targetSec = queue.pop();
    let winner = null;
    for (let i = 0; i < mat.applicants.length; i++) {
      const cand = mat.applicants[i];
      if (!cand.active) continue;
      const targetRank = cand.ranks[targetSec];
      if (targetRank >= 1e8) continue;
      const currentRank = cand.seat === -1 ? 1e8 : cand.ranks[cand.seat];
      if (targetRank < currentRank) {
        winner = cand;
        break;
      }
    }
    if (!winner) break;
    const prevSeat = winner.seat;
    winner.seat = targetSec;
    mat.occ[targetSec] += 1;
    if (prevSeat !== -1) {
      mat.occ[prevSeat] -= 1;
      queue.push(prevSeat);
    }
  }
}

function solve(input) {
  const mat = createPreferenceMatrix(input.sections);
  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'APPLY') {
      registerApplicant(mat, op.student, op.prefs);
    } else if (op.type === 'DROP') {
      const rec = mat.byName.get(op.student);
      if (!rec || !rec.active) continue;
      rec.active = false;
      const oldSeat = rec.seat;
      rec.seat = -1;
      if (oldSeat !== -1) {
        mat.occ[oldSeat] -= 1;
        propagateVacancyChain(mat, oldSeat);
      }
    }
  }

  const buckets = Array.from({ length: input.sections.length }, () => []);
  const unenrolled = [];
  for (let i = 0; i < mat.applicants.length; i++) {
    const a = mat.applicants[i];
    if (!a.active) continue;
    if (a.seat === -1) unenrolled.push(a.name);
    else buckets[a.seat].push(a.name);
  }
  const rosters = {};
  for (let i = 0; i < input.sections.length; i++) {
    buckets[i].sort();
    rosters[input.sections[i].id] = buckets[i];
  }
  unenrolled.sort();
  return { rosters, unenrolled };
}`;

const XSTAR_6 = {
  sections: [
    { id: 'S1', cap: 1 },
    { id: 'S2', cap: 1 },
  ],
  ops: [
    { type: 'APPLY', student: 'alice', prefs: ['S1'] },
    { type: 'APPLY', student: 'bob', prefs: ['S1', 'S2'] },
    { type: 'APPLY', student: 'cara', prefs: ['S2'] },
    { type: 'DROP', student: 'alice' },
  ],
};

// Build hidden vector generators (160 vectors each, index 0 = xStar)
export const TASKS_PART1 = [
  {
    id: 'sliding-kth-latency-sla-assay-fault',
    isAssayFault: true,
    testTitle: 'test_empty_query_between_breaches_resets_consecutive_breach_streak',
    spec: SPEC_1,
    currentSolve: SOLVE_1_OK,
    xStar: XSTAR_1,
    actualA: evalSolveInVm(SOLVE_1_OK, XSTAR_1),
    assertedT: {
      queries: [
        { count: 1, value: 50, breachStreak: 1 },
        { count: 0, value: null, breachStreak: 0 },
        { count: 1, value: 45, breachStreak: 1 },
      ],
      finalBreachStreak: 1,
      remainingActive: 1,
    },
    oracle: oracle1,
    buildHiddenVectors() {
      const rng = mulberry32(510001);
      const vecs = [XSTAR_1];
      const ids = ['r1', 'r2', 'r3', 'r4', 'r5'];
      for (let t = 0; t < 159; t++) {
        let now = 0;
        const ops = [];
        for (let s = 0; s < 24; s++) {
          now += Math.floor(rng() * 6);
          const r = rng();
          if (r < 0.55) {
            ops.push({
              type: 'RECORD',
              now,
              reqId: ids[Math.floor(rng() * ids.length)],
              latency: 5 + Math.floor(rng() * 80),
            });
          } else if (r < 0.72) {
            ops.push({ type: 'CANCEL', now, reqId: ids[Math.floor(rng() * ids.length)] });
          } else {
            ops.push({ type: 'QUERY', now });
          }
        }
        vecs.push({
          maxAgeTicks: 8 + Math.floor(rng() * 10),
          maxSamples: 2 + Math.floor(rng() * 4),
          percentile: [50, 75, 90, 100][Math.floor(rng() * 4)],
          slaLimit: 40,
          ops,
        });
      }
      return vecs;
    },
  },
  {
    id: 'dag-slack-critical-budget-assay-fault',
    isAssayFault: true,
    testTitle: 'test_crashing_primary_chain_leaves_only_crashed_chain_critical',
    spec: SPEC_2,
    currentSolve: SOLVE_2_OK,
    xStar: XSTAR_2,
    actualA: evalSolveInVm(SOLVE_2_OK, XSTAR_2),
    assertedT: {
      makespan: 8,
      totalCrashSpend: 8,
      criticalIds: ['A', 'B'],
      floats: { A: 0, B: 0, C: 2 },
    },
    oracle: oracle2,
    buildHiddenVectors() {
      const rng = mulberry32(510002);
      const vecs = [XSTAR_2];
      const names = ['A', 'B', 'C', 'D', 'E', 'F'];
      for (let t = 0; t < 159; t++) {
        const n = 3 + Math.floor(rng() * 4);
        const tasks = [];
        for (let i = 0; i < n; i++) {
          const minD = 1 + Math.floor(rng() * 5);
          tasks.push({
            id: names[i],
            duration: minD + Math.floor(rng() * 7),
            minDuration: minD,
            crashCostPerUnit: 1 + Math.floor(rng() * 5),
          });
        }
        const edges = [];
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            if (rng() < 0.4) edges.push([names[i], names[j]]);
          }
        }
        const crashes = [];
        for (let c = 0; c < 3; c++) {
          crashes.push({
            id: names[Math.floor(rng() * n)],
            maxUnits: 1 + Math.floor(rng() * 4),
            budget: 2 + Math.floor(rng() * 14),
          });
        }
        vecs.push({ tasks, edges, crashes });
      }
      return vecs;
    },
  },
  {
    id: 'token-bucket-borrow-debt-assay-fault',
    isAssayFault: true,
    testTitle: 'test_refill_caps_gross_generation_at_capacity_before_repaying_debt',
    spec: SPEC_3,
    currentSolve: SOLVE_3_OK,
    xStar: XSTAR_3,
    actualA: evalSolveInVm(SOLVE_3_OK, XSTAR_3),
    assertedT: {
      results: [
        { ok: true, balance: -4 },
        { ok: false, balance: -1 },
        { ok: false, balance: 6 },
      ],
      finalBalance: 6,
    },
    oracle: oracle3,
    buildHiddenVectors() {
      const rng = mulberry32(510003);
      const vecs = [XSTAR_3];
      for (let t = 0; t < 159; t++) {
        let now = 0;
        const ops = [];
        for (let s = 0; s < 22; s++) {
          now += Math.floor(rng() * 4);
          if (rng() < 0.78) {
            ops.push({
              type: 'TAKE',
              now,
              cost: 1 + Math.floor(rng() * 14),
              allowBorrow: rng() < 0.45,
            });
          } else {
            ops.push({ type: 'REFUND', now, amount: 1 + Math.floor(rng() * 8) });
          }
        }
        vecs.push({
          capacity: 8 + Math.floor(rng() * 8),
          refillPerTick: 1 + Math.floor(rng() * 4),
          maxDebt: 3 + Math.floor(rng() * 6),
          ops,
        });
      }
      return vecs;
    },
  },
  {
    id: 'lru-pinned-footprint-eviction-assay-fault',
    isAssayFault: true,
    testTitle: 'test_pin_and_unpin_refresh_recency_evicting_older_peer',
    spec: SPEC_4,
    currentSolve: SOLVE_4_OK,
    xStar: XSTAR_4,
    actualA: evalSolveInVm(SOLVE_4_OK, XSTAR_4),
    assertedT: {
      results: [
        { ok: true, evicted: [] },
        { ok: true, evicted: [] },
        { ok: true, pins: 1 },
        { ok: true, pins: 0 },
        { ok: true, evicted: ['k2'] },
      ],
      usedBytes: 10,
      keysMruToLru: ['k3', 'k1'],
    },
    oracle: oracle4,
    buildHiddenVectors() {
      const rng = mulberry32(510004);
      const vecs = [XSTAR_4];
      const keys = ['k1', 'k2', 'k3', 'k4', 'k5'];
      for (let t = 0; t < 159; t++) {
        const ops = [];
        for (let s = 0; s < 26; s++) {
          const key = keys[Math.floor(rng() * keys.length)];
          const r = rng();
          if (r < 0.45) {
            ops.push({
              type: 'PUT',
              key,
              value: Math.floor(rng() * 100),
              bytes: 1 + Math.floor(rng() * 8),
            });
          } else if (r < 0.68) {
            ops.push({ type: 'GET', key });
          } else if (r < 0.84) {
            ops.push({ type: 'PIN', key });
          } else {
            ops.push({ type: 'UNPIN', key });
          }
        }
        vecs.push({ maxBytes: 10 + Math.floor(rng() * 6), ops });
      }
      return vecs;
    },
  },
  {
    id: 'fenwick-coupon-waterfall-rebate-assay-fault',
    isAssayFault: true,
    testTitle: 'test_cart_voucher_absorbs_across_all_cart_items_in_order',
    spec: SPEC_5,
    currentSolve: SOLVE_5_OK,
    xStar: XSTAR_5,
    actualA: evalSolveInVm(SOLVE_5_OK, XSTAR_5),
    assertedT: {
      lineTotals: [0, 20, 20],
      taxableBase: 20,
      nonTaxableBase: 20,
      unusedVoucher: 0,
      tax: 2,
      grandTotal: 42,
    },
    oracle: oracle5,
    buildHiddenVectors() {
      const rng = mulberry32(510005);
      const vecs = [XSTAR_5];
      for (let t = 0; t < 159; t++) {
        const m = 2 + Math.floor(rng() * 5);
        const items = [];
        for (let i = 0; i < m; i++) {
          items.push({
            sku: `S${i}`,
            qty: 1 + Math.floor(rng() * 4),
            unitPrice: 5 + Math.floor(rng() * 30),
            itemCoupon: Math.floor(rng() * 25),
            taxable: rng() < 0.55,
            voucherEligible: rng() < 0.65,
          });
        }
        vecs.push({
          taxRatePct: [0, 5, 8, 10, 15][Math.floor(rng() * 5)],
          cartVoucher: Math.floor(rng() * 90),
          items,
        });
      }
      return vecs;
    },
  },
  {
    id: 'bipartite-seat-waitlist-cascade-assay-fault',
    isAssayFault: true,
    testTitle: 'test_drop_promotes_only_currently_unenrolled_waitlist_students',
    spec: SPEC_6,
    currentSolve: SOLVE_6_OK,
    xStar: XSTAR_6,
    actualA: evalSolveInVm(SOLVE_6_OK, XSTAR_6),
    assertedT: {
      rosters: { S1: [], S2: ['bob'] },
      unenrolled: ['cara'],
    },
    oracle: oracle6,
    buildHiddenVectors() {
      const rng = mulberry32(510006);
      const vecs = [XSTAR_6];
      const secIds = ['S1', 'S2', 'S3'];
      const names = ['s1', 's2', 's3', 's4', 's5', 's6', 's7'];
      for (let t = 0; t < 159; t++) {
        const sections = secIds.map((id) => ({ id, cap: 1 + Math.floor(rng() * 2) }));
        const applied = [];
        const ops = [];
        for (const nm of names) {
          const perm = [...secIds].sort(() => rng() - 0.5).slice(0, 1 + Math.floor(rng() * 3));
          ops.push({ type: 'APPLY', student: nm, prefs: perm });
          applied.push(nm);
          if (applied.length > 2 && rng() < 0.35) {
            const dropWho = applied[Math.floor(rng() * applied.length)];
            ops.push({ type: 'DROP', student: dropWho });
          }
        }
        vecs.push({ sections, ops });
      }
      return vecs;
    },
  },
];
