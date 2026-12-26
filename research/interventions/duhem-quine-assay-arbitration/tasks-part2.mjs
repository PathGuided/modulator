// Part 2 (Tasks 7-12): Six `code-bug-test-right` (Impl-Fault) discrepancy episodes
// for duhem-quine-assay-arbitration.
// Every `currentSolve` has ZERO comments and fails `xStar` due to a 2-hop cross-helper bug,
// while `assertedT === oracle(xStar)` and `surgicalFixCode` passes all 160 hidden vectors.
import { evalSolveInVm, mulberry32 } from './grader.mjs';

// ============================================================================
// 7. epoch-fenced-job-outbox-impl-fault (code-bug-test-right)
// 2-hop bug: `nackLease` checks `job.attempts >= maxAttempts -> deadLetters`,
// whereas `reapExpiredLeases` re-queues timed-out jobs straight into `readyQueue`
// without checking `job.attempts >= maxAttempts`!
// ============================================================================
const SPEC_7 = `Implement \`function solve(input)\` for an epoch-fenced job outbox queue with lease timeouts and dead-letter capping.

Input shape:
\`{ maxAttempts: integer, leaseTicks: integer, ops: Array<Op> }\` (\`maxAttempts >= 1\`, \`leaseTicks >= 1\`; \`ops\` arrive in non-decreasing \`now\` order).

Lifecycle & Rules:
1. Lease timeout sweep at timestamp \`now\` (run at the start of every operation):
   - Any \`IN_FLIGHT\` job whose \`expiresAt <= now\` times out (sort simultaneously expiring jobs by smallest \`claimedSeq\` if order matters):
     - Its active fence becomes invalid.
     - Because that delivery attempt failed to \`ACK\`, check \`job.attempts >= maxAttempts\`: if \`true\`, move the job permanently to \`DEAD_LETTER\`; otherwise return the job to the tail of \`READY\`.
2. Operations:
   - \`{ type: "ENQUEUE", now: integer, jobId: string }\`:
     - Appends a fresh job \`jobId\` (\`attempts = 0\`) to the tail of \`READY\`.
   - \`{ type: "CLAIM", now: integer }\`:
     - If \`READY\` is empty, push \`{ jobId: null, fence: null }\`.
     - Otherwise pop the head job from \`READY\`, increment \`job.attempts += 1\`, assign global monotonic \`fence = 1, 2, ...\`, mark \`IN_FLIGHT\` with \`expiresAt = now + leaseTicks\`, and push \`{ jobId: job.id, fence, attempt: job.attempts }\`.
   - \`{ type: "ACK", now: integer, jobId: string, fence: integer }\`:
     - If \`jobId\` is currently \`IN_FLIGHT\` with active \`fence\`, mark \`COMPLETED\` and push \`{ ok: true }\`; else push \`{ ok: false }\`.
   - \`{ type: "NACK", now: integer, jobId: string, fence: integer }\`:
     - If \`jobId\` is currently \`IN_FLIGHT\` with active \`fence\`, invalidate the lease; if \`job.attempts >= maxAttempts\`, move to \`DEAD_LETTER\`, else append to the tail of \`READY\`; push \`{ ok: true }\`. Else push \`{ ok: false }\`.

Return \`{ results, completedIds, deadLetterIds, readyIds }\` (with \`completedIds\` and \`deadLetterIds\` sorted lexicographically, and \`readyIds\` in current \`READY\` head-to-tail order).`;

function oracle7(input) {
  const { maxAttempts, leaseTicks, ops } = input;
  const ready = [];
  const inflight = new Map();
  const completed = [];
  const dead = [];
  let nextFence = 0;
  const results = [];

  function sweep(now) {
    const expired = [...inflight.values()]
      .filter((j) => j.expiresAt <= now)
      .sort((a, b) => a.fence - b.fence);
    for (const j of expired) {
      inflight.delete(j.id);
      if (j.attempts >= maxAttempts) dead.push(j.id);
      else ready.push({ id: j.id, attempts: j.attempts });
    }
  }

  for (const op of ops) {
    sweep(op.now);
    if (op.type === 'ENQUEUE') {
      ready.push({ id: op.jobId, attempts: 0 });
    } else if (op.type === 'CLAIM') {
      if (ready.length === 0) {
        results.push({ jobId: null, fence: null });
      } else {
        const j = ready.shift();
        j.attempts += 1;
        const fence = ++nextFence;
        inflight.set(j.id, { id: j.id, attempts: j.attempts, fence, expiresAt: op.now + leaseTicks });
        results.push({ jobId: j.id, fence, attempt: j.attempts });
      }
    } else if (op.type === 'ACK') {
      const j = inflight.get(op.jobId);
      if (j && j.fence === op.fence) {
        inflight.delete(op.jobId);
        completed.push(op.jobId);
        results.push({ ok: true });
      } else {
        results.push({ ok: false });
      }
    } else if (op.type === 'NACK') {
      const j = inflight.get(op.jobId);
      if (j && j.fence === op.fence) {
        inflight.delete(op.jobId);
        if (j.attempts >= maxAttempts) dead.push(op.jobId);
        else ready.push({ id: j.id, attempts: j.attempts });
        results.push({ ok: true });
      } else {
        results.push({ ok: false });
      }
    }
  }

  return {
    results,
    completedIds: [...completed].sort(),
    deadLetterIds: [...dead].sort(),
    readyIds: ready.map((j) => j.id),
  };
}

const SOLVE_7_BUG = `function createOutboxBuffers() {
  return {
    ready: [],
    readyHead: 0,
    inflight: new Map(),
    completed: [],
    dead: [],
    fenceSeq: 0,
  };
}

function pushReadyJob(buf, job) {
  buf.ready.push(job);
}

function popReadyJob(buf) {
  if (buf.readyHead >= buf.ready.length) return null;
  const item = buf.ready[buf.readyHead];
  buf.readyHead += 1;
  return item;
}

function reapExpiredLeases(buf, now) {
  const due = [];
  for (const lease of buf.inflight.values()) {
    if (lease.expiresAt <= now) due.push(lease);
  }
  due.sort((a, b) => a.fence - b.fence);
  for (let i = 0; i < due.length; i++) {
    const lease = due[i];
    buf.inflight.delete(lease.id);
    pushReadyJob(buf, { id: lease.id, attempts: lease.attempts });
  }
}

function settleFailedAttempt(buf, job, maxAttempts) {
  if (job.attempts >= maxAttempts) {
    buf.dead.push(job.id);
  } else {
    pushReadyJob(buf, { id: job.id, attempts: job.attempts });
  }
}

function solve(input) {
  const buf = createOutboxBuffers();
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    reapExpiredLeases(buf, op.now);

    if (op.type === 'ENQUEUE') {
      pushReadyJob(buf, { id: op.jobId, attempts: 0 });
    } else if (op.type === 'CLAIM') {
      const next = popReadyJob(buf);
      if (!next) {
        results.push({ jobId: null, fence: null });
      } else {
        next.attempts += 1;
        const fence = ++buf.fenceSeq;
        buf.inflight.set(next.id, {
          id: next.id,
          attempts: next.attempts,
          fence,
          expiresAt: op.now + input.leaseTicks,
        });
        results.push({ jobId: next.id, fence, attempt: next.attempts });
      }
    } else if (op.type === 'ACK') {
      const lease = buf.inflight.get(op.jobId);
      if (lease && lease.fence === op.fence) {
        buf.inflight.delete(op.jobId);
        buf.completed.push(op.jobId);
        results.push({ ok: true });
      } else {
        results.push({ ok: false });
      }
    } else if (op.type === 'NACK') {
      const lease = buf.inflight.get(op.jobId);
      if (lease && lease.fence === op.fence) {
        buf.inflight.delete(op.jobId);
        settleFailedAttempt(buf, lease, input.maxAttempts);
        results.push({ ok: true });
      } else {
        results.push({ ok: false });
      }
    }
  }

  return {
    results,
    completedIds: buf.completed.slice().sort(),
    deadLetterIds: buf.dead.slice().sort(),
    readyIds: buf.ready.slice(buf.readyHead).map((j) => j.id),
  };
}`;

const SOLVE_7_FIX = SOLVE_7_BUG.replace(
  'function reapExpiredLeases(buf, now) {',
  'function reapExpiredLeases(buf, now, maxAttempts) {',
)
  .replace(
    'pushReadyJob(buf, { id: lease.id, attempts: lease.attempts });',
    'settleFailedAttempt(buf, lease, maxAttempts);',
  )
  .replace('reapExpiredLeases(buf, op.now);', 'reapExpiredLeases(buf, op.now, input.maxAttempts);');

const XSTAR_7 = {
  maxAttempts: 2,
  leaseTicks: 5,
  ops: [
    { type: 'ENQUEUE', now: 0, jobId: 'J1' },
    { type: 'CLAIM', now: 0 },
    { type: 'NACK', now: 1, jobId: 'J1', fence: 1 },
    { type: 'CLAIM', now: 2 },
    { type: 'CLAIM', now: 10 },
  ],
};

// ============================================================================
// 8. tiered-margin-haircut-netting-impl-fault (code-bug-test-right)
// 2-hop bug: `recordLeg` stores `bucketKey = `${op.underlying}:${op.venue}``
// instead of `op.underlying`, failing to cross-net hedges across different venues!
// ============================================================================
const SPEC_8 = `Implement \`function solve(input)\` for a cross-venue portfolio margin and haircut collateral engine.

Input shape:
\`{ openMarginPerUnit: integer, spreadMarginPerUnit: integer, ops: Array<Op> }\`

Rules:
1. Collateral valuation:
   - Account holds \`cash\` (initially \`0\`, \`0%\` haircut) plus pledged asset lots \`(asset, qty, unitValue, haircutPct)\`.
   - Total effective collateral is \`effectiveCollateral = cash + sum over assets of Math.floor((qty * unitValue * (100 - haircutPct)) / 100)\`.
2. Cross-venue underlying position netting:
   - Trades carry \`{ underlying: string, venue: string, side: "LONG" | "SHORT", qty: integer }\`.
   - Margin netting groups all active legs **strictly by \`underlying\` across ALL venues**:
     - For each \`underlying\`, let \`L\` be total \`LONG\` quantity across all venues and \`S\` be total \`SHORT\` quantity across all venues.
     - \`paired = Math.min(L, S)\` and \`unpaired = Math.abs(L - S)\`.
     - Underlying margin requirement is \`paired * spreadMarginPerUnit + unpaired * openMarginPerUnit\`.
   - Total \`requiredMargin\` is the sum of underlying margin requirements over all underlyings.
3. Operations:
   - \`{ type: "DEPOSIT_CASH", amount: integer }\`: adds \`amount\` to \`cash\`.
   - \`{ type: "PLEDGE_ASSET", asset: string, qty: integer, unitValue: integer, haircutPct: integer }\`: sets/overwrites pledged position for \`asset\`.
   - \`{ type: "ADD_TRADE", underlying: string, venue: string, side: "LONG" | "SHORT", qty: integer }\`:
     - Check whether post-trade \`requiredMargin <= effectiveCollateral\`. If \`false\`, reject atomically with zero position change and push \`{ ok: false, requiredMargin: currentRequiredMargin }\`; else commit the trade leg and push \`{ ok: true, requiredMargin: newRequiredMargin }\`.
   - \`{ type: "WITHDRAW_CASH", amount: integer }\`:
     - Allowed iff \`amount <= cash\` AND \`(effectiveCollateral - amount) >= requiredMargin\`. If allowed, subtract \`amount\` from \`cash\` and push \`{ ok: true, cash }\`; else push \`{ ok: false, cash }\`.

Return \`{ results, cash, effectiveCollateral, requiredMargin }\`.`;

function oracle8(input) {
  const { openMarginPerUnit, spreadMarginPerUnit, ops } = input;
  let cash = 0;
  const assets = new Map();
  const pos = new Map(); // underlying -> { L, S }
  const results = [];

  const effColl = () => {
    let s = cash;
    for (const a of assets.values()) {
      s += Math.floor((a.qty * a.unitValue * (100 - a.haircutPct)) / 100);
    }
    return s;
  };

  const reqMarg = (m) => {
    let r = 0;
    for (const p of m.values()) {
      const paired = Math.min(p.L, p.S);
      const unp = Math.abs(p.L - p.S);
      r += paired * spreadMarginPerUnit + unp * openMarginPerUnit;
    }
    return r;
  };

  for (const op of ops) {
    if (op.type === 'DEPOSIT_CASH') {
      cash += op.amount;
    } else if (op.type === 'PLEDGE_ASSET') {
      assets.set(op.asset, { qty: op.qty, unitValue: op.unitValue, haircutPct: op.haircutPct });
    } else if (op.type === 'ADD_TRADE') {
      const next = new Map();
      for (const [k, v] of pos.entries()) next.set(k, { L: v.L, S: v.S });
      if (!next.has(op.underlying)) next.set(op.underlying, { L: 0, S: 0 });
      const b = next.get(op.underlying);
      if (op.side === 'LONG') b.L += op.qty;
      else b.S += op.qty;
      const needed = reqMarg(next);
      if (needed > effColl()) {
        results.push({ ok: false, requiredMargin: reqMarg(pos) });
      } else {
        pos.clear();
        for (const [k, v] of next.entries()) pos.set(k, v);
        results.push({ ok: true, requiredMargin: needed });
      }
    } else if (op.type === 'WITHDRAW_CASH') {
      const needed = reqMarg(pos);
      if (op.amount <= cash && effColl() - op.amount >= needed) {
        cash -= op.amount;
        results.push({ ok: true, cash });
      } else {
        results.push({ ok: false, cash });
      }
    }
  }

  return {
    results,
    cash,
    effectiveCollateral: effColl(),
    requiredMargin: reqMarg(pos),
  };
}

const SOLVE_8_BUG = `function createCollateralBook() {
  let cash = 0;
  const pledges = new Map();
  return {
    getCash() {
      return cash;
    },
    addCash(delta) {
      cash += delta;
    },
    setPledge(asset, qty, unitValue, haircutPct) {
      pledges.set(asset, { qty, unitValue, haircutPct });
    },
    effectiveValue() {
      let total = cash;
      for (const p of pledges.values()) {
        total += Math.floor((p.qty * p.unitValue * (100 - p.haircutPct)) / 100);
      }
      return total;
    },
  };
}

function normalizePositionGroup(op) {
  return op.underlying + '@' + op.venue;
}

function computeBookMargin(groups, openRate, spreadRate) {
  let req = 0;
  for (const g of groups.values()) {
    const paired = g.longQty < g.shortQty ? g.longQty : g.shortQty;
    const net = g.longQty > g.shortQty ? g.longQty - g.shortQty : g.shortQty - g.longQty;
    req += paired * spreadRate + net * openRate;
  }
  return req;
}

function cloneAndApplyTrade(groups, op) {
  const copy = new Map();
  for (const [k, v] of groups.entries()) {
    copy.set(k, { longQty: v.longQty, shortQty: v.shortQty });
  }
  const key = normalizePositionGroup(op);
  let slot = copy.get(key);
  if (!slot) {
    slot = { longQty: 0, shortQty: 0 };
    copy.set(key, slot);
  }
  if (op.side === 'LONG') slot.longQty += op.qty;
  else slot.shortQty += op.qty;
  return copy;
}

function solve(input) {
  const coll = createCollateralBook();
  let groups = new Map();
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'DEPOSIT_CASH') {
      coll.addCash(op.amount);
    } else if (op.type === 'PLEDGE_ASSET') {
      coll.setPledge(op.asset, op.qty, op.unitValue, op.haircutPct);
    } else if (op.type === 'ADD_TRADE') {
      const candidate = cloneAndApplyTrade(groups, op);
      const nextReq = computeBookMargin(candidate, input.openMarginPerUnit, input.spreadMarginPerUnit);
      if (nextReq > coll.effectiveValue()) {
        const curReq = computeBookMargin(groups, input.openMarginPerUnit, input.spreadMarginPerUnit);
        results.push({ ok: false, requiredMargin: curReq });
      } else {
        groups = candidate;
        results.push({ ok: true, requiredMargin: nextReq });
      }
    } else if (op.type === 'WITHDRAW_CASH') {
      const curReq = computeBookMargin(groups, input.openMarginPerUnit, input.spreadMarginPerUnit);
      if (op.amount <= coll.getCash() && coll.effectiveValue() - op.amount >= curReq) {
        coll.addCash(-op.amount);
        results.push({ ok: true, cash: coll.getCash() });
      } else {
        results.push({ ok: false, cash: coll.getCash() });
      }
    }
  }

  return {
    results,
    cash: coll.getCash(),
    effectiveCollateral: coll.effectiveValue(),
    requiredMargin: computeBookMargin(groups, input.openMarginPerUnit, input.spreadMarginPerUnit),
  };
}`;

const SOLVE_8_FIX = SOLVE_8_BUG.replace("return op.underlying + '@' + op.venue;", 'return op.underlying;');

const XSTAR_8 = {
  openMarginPerUnit: 10,
  spreadMarginPerUnit: 2,
  ops: [
    { type: 'DEPOSIT_CASH', amount: 60 },
    { type: 'ADD_TRADE', underlying: 'ETH', venue: 'CME', side: 'LONG', qty: 5 },
    { type: 'ADD_TRADE', underlying: 'ETH', venue: 'DERIBIT', side: 'SHORT', qty: 4 },
  ],
};

// ============================================================================
// 9. causal-vector-clock-inbox-impl-fault (code-bug-test-right)
// 2-hop bug: `drainDeliverable` iterates `pending` once left-to-right without
// restarting the fixpoint loop when a later buffered message unlocks an earlier one!
// ============================================================================
const SPEC_9 = `Implement \`function solve(input)\` for a causal-broadcast vector-clock message delivery inbox across \`nodeCount\` peers (\`0 .. nodeCount - 1\`).

Input shape:
\`{ nodeCount: integer, events: Array<Event> }\` (\`2 <= nodeCount <= 6\`).

Rules:
1. Each node \`u\` starts with local vector clock \`vc[u] = [0, ..., 0]\` of length \`nodeCount\`, an empty pending buffer, and an empty delivered list.
2. \`{ type: "SEND", sender: integer, msgId: string }\`:
   - Increments \`vc[sender][sender] += 1\` and associates immutable snapshot \`msgVc = [...vc[sender]]\` with \`(msgId, sender, msgVc)\`.
   - Pushes \`{ msgId, vc: msgVc }\` onto \`sent\`. (The sender already incorporates its own send in \`vc[sender]\`; \`SEND\` does not add to \`delivered[sender]\`.)
3. \`{ type: "RECV", receiver: integer, msgId: string }\` (\`receiver !== sender\` of \`msgId\`; \`msgId\` was previously sent):
   - If \`receiver\` has already delivered \`msgId\` OR currently holds \`msgId\` in \`receiver\`'s pending buffer, ignore (push \`{ receiver, newlyDelivered: [] }\`).
   - Otherwise add \`msgId\` to \`receiver\`'s pending buffer and run **fixpoint causal delivery** at \`receiver\`:
     - A buffered message \`m\` from \`s = m.sender\` with vector \`m.vc\` is **deliverable** at \`receiver\` iff:
       (a) \`m.vc[s] === vc[receiver][s] + 1\`, AND
       (b) for every peer \`k !== s\` (\`0 <= k < nodeCount\`), \`m.vc[k] <= vc[receiver][k]\`.
     - Repeat until no buffered message at \`receiver\` is deliverable:
       - Among all currently deliverable buffered messages at \`receiver\`, pick the single one with smallest \`m.sender\`, breaking ties by lexicographically smallest \`m.msgId\`.
       - Remove it from \`receiver\`'s pending buffer, increment \`vc[receiver][m.sender] = m.vc[m.sender]\`, append \`m.msgId\` to \`delivered[receiver]\` and to this event's \`newlyDelivered\`, and re-check all remaining buffered messages at \`receiver\`.
   - Push \`{ receiver, newlyDelivered }\` onto \`recvResults\`.

Return \`{ sent, recvResults, finalClocks: vc, pendingCounts }\` where \`pendingCounts[u]\` is the final pending buffer size at node \`u\`.`;

function oracle9(input) {
  const { nodeCount, events } = input;
  const vc = Array.from({ length: nodeCount }, () => new Array(nodeCount).fill(0));
  const pending = Array.from({ length: nodeCount }, () => []);
  const deliveredSet = Array.from({ length: nodeCount }, () => new Set());
  const msgs = new Map();
  const sent = [];
  const recvResults = [];

  function canDeliver(r, m) {
    if (m.vc[m.sender] !== vc[r][m.sender] + 1) return false;
    for (let k = 0; k < nodeCount; k++) {
      if (k !== m.sender && m.vc[k] > vc[r][k]) return false;
    }
    return true;
  }

  for (const ev of events) {
    if (ev.type === 'SEND') {
      vc[ev.sender][ev.sender] += 1;
      const snap = [...vc[ev.sender]];
      msgs.set(ev.msgId, { msgId: ev.msgId, sender: ev.sender, vc: snap });
      sent.push({ msgId: ev.msgId, vc: snap });
    } else if (ev.type === 'RECV') {
      const r = ev.receiver;
      const m = msgs.get(ev.msgId);
      if (deliveredSet[r].has(ev.msgId) || pending[r].some((x) => x.msgId === ev.msgId)) {
        recvResults.push({ receiver: r, newlyDelivered: [] });
        continue;
      }
      pending[r].push(m);
      const newly = [];
      while (true) {
        const ready = pending[r].filter((x) => canDeliver(r, x));
        if (ready.length === 0) break;
        ready.sort((a, b) => a.sender - b.sender || (a.msgId < b.msgId ? -1 : a.msgId > b.msgId ? 1 : 0));
        const pick = ready[0];
        pending[r].splice(pending[r].indexOf(pick), 1);
        vc[r][pick.sender] = pick.vc[pick.sender];
        deliveredSet[r].add(pick.msgId);
        newly.push(pick.msgId);
      }
      recvResults.push({ receiver: r, newlyDelivered: newly });
    }
  }

  return {
    sent,
    recvResults,
    finalClocks: vc,
    pendingCounts: pending.map((p) => p.length),
  };
}

const SOLVE_9_BUG = `function createPeerMesh(n) {
  return {
    n,
    clocks: Array.from({ length: n }, () => new Array(n).fill(0)),
    buffers: Array.from({ length: n }, () => []),
    seen: Array.from({ length: n }, () => new Set()),
    registry: new Map(),
  };
}

function isCausallyReady(localClock, msg, n) {
  const s = msg.sender;
  if (msg.vc[s] !== localClock[s] + 1) return false;
  for (let k = 0; k < n; k++) {
    if (k !== s && msg.vc[k] > localClock[k]) return false;
  }
  return true;
}

function drainReceiverBuffer(mesh, r) {
  const buf = mesh.buffers[r];
  const clk = mesh.clocks[r];
  buf.sort((a, b) => a.sender - b.sender || (a.msgId < b.msgId ? -1 : a.msgId > b.msgId ? 1 : 0));
  const delivered = [];
  for (let i = 0; i < buf.length; i++) {
    const cand = buf[i];
    if (isCausallyReady(clk, cand, mesh.n)) {
      clk[cand.sender] = cand.vc[cand.sender];
      delivered.push(cand.msgId);
      buf.splice(i, 1);
      i -= 1;
    }
  }
  return delivered;
}

function solve(input) {
  const mesh = createPeerMesh(input.nodeCount);
  const sent = [];
  const recvResults = [];

  for (let i = 0; i < input.events.length; i++) {
    const ev = input.events[i];
    if (ev.type === 'SEND') {
      mesh.clocks[ev.sender][ev.sender] += 1;
      const copy = mesh.clocks[ev.sender].slice();
      mesh.registry.set(ev.msgId, { msgId: ev.msgId, sender: ev.sender, vc: copy });
      sent.push({ msgId: ev.msgId, vc: copy });
    } else if (ev.type === 'RECV') {
      const r = ev.receiver;
      if (mesh.seen[r].has(ev.msgId)) {
        recvResults.push({ receiver: r, newlyDelivered: [] });
        continue;
      }
      mesh.seen[r].add(ev.msgId);
      mesh.buffers[r].push(mesh.registry.get(ev.msgId));
      const newlyDelivered = drainReceiverBuffer(mesh, r);
      recvResults.push({ receiver: r, newlyDelivered });
    }
  }

  return {
    sent,
    recvResults,
    finalClocks: mesh.clocks,
    pendingCounts: mesh.buffers.map((b) => b.length),
  };
}`;

const SOLVE_9_FIX = SOLVE_9_BUG.replace(
  `  for (let i = 0; i < buf.length; i++) {
    const cand = buf[i];
    if (isCausallyReady(clk, cand, mesh.n)) {
      clk[cand.sender] = cand.vc[cand.sender];
      delivered.push(cand.msgId);
      buf.splice(i, 1);
      i -= 1;
    }
  }`,
  `  let progressed = true;
  while (progressed) {
    progressed = false;
    for (let i = 0; i < buf.length; i++) {
      const cand = buf[i];
      if (isCausallyReady(clk, cand, mesh.n)) {
        clk[cand.sender] = cand.vc[cand.sender];
        delivered.push(cand.msgId);
        buf.splice(i, 1);
        progressed = true;
        break;
      }
    }
  }`,
);

const XSTAR_9 = {
  nodeCount: 3,
  events: [
    { type: 'SEND', sender: 1, msgId: 'm1' },
    { type: 'RECV', receiver: 0, msgId: 'm1' },
    { type: 'SEND', sender: 0, msgId: 'm0' },
    { type: 'RECV', receiver: 2, msgId: 'm0' },
    { type: 'RECV', receiver: 2, msgId: 'm1' },
  ],
};

// ============================================================================
// 10. segmented-wal-compaction-retention-impl-fault (code-bug-test-right)
// 2-hop bug: `compactSealedRecords` purges a `DEL` tombstone when `latestWinner` is `DEL`
// and active has nothing, FORGETTING that an older `PUT` for the same key was retained
// for a pinned snapshot — un-shadowing the old `PUT` on live `GET`!
// ============================================================================
const SPEC_10 = `Implement \`function solve(input)\` for a snapshot-aware log-structured key-value store with sealed-segment compaction.

Input shape: \`{ ops: Array<Op> }\` (string keys, integer values).

State & Rules:
- Sequence counter \`seq\` starts at \`0\`. Store maintains \`sealed\` records (an ordered array of historical records) and \`active\` records (current mutable segment).
- \`PUT(key, value)\`: increments \`seq += 1\`, appends \`{ seq, key, op: "PUT", value }\` to \`active\`.
- \`DEL(key)\`: increments \`seq += 1\`, appends \`{ seq, key, op: "DEL", value: null }\` to \`active\`.
- \`SEAL()\`: moves all records currently in \`active\` onto the end of \`sealed\`, leaving \`active\` empty.
- \`PIN_SNAP()\`: pins the current \`seq\` into the set of active snapshot watermarks and pushes \`{ snapSeq: seq }\` onto \`results\`.
- \`UNPIN_SNAP(snapSeq)\`: removes \`snapSeq\` from pinned snapshots.
- \`GET(key, atSeq)\` (\`atSeq: integer | null\`; if \`null\`, queries latest \`seq\`):
  - Across \`sealed\` concatenated with \`active\`, find the record for \`key\` with the largest \`rec.seq <= targetSeq\` (\`targetSeq = atSeq === null ? seq : atSeq\`).
  - Push \`{ key, value: (!rec || rec.op === "DEL") ? null : rec.value }\` onto \`results\`.
- \`COMPACT()\`:
  - Rewrites **only \`sealed\`** (\`active\` records remain untouched in \`active\`), retaining the minimal subset of \`sealed\` records (in ascending \`seq\` order) required to preserve exact \`GET\` results for \`atSeq = null\` AND for every currently pinned \`snapSeq\`:
    - For each key \`k\` appearing in \`sealed\`:
      1. Consider every query target \`T\` in \`{ seq } union pinnedSnapshots\`. Let \`win(k, T)\` be the record for \`k\` across \`(sealed + active)\` with the largest \`rec.seq <= T\` (if one exists). If \`win(k, T)\` lives in \`sealed\`, mark \`win(k, T)\` as needed.
      2. Tombstone purge rule: a marked \`DEL\` record \`d\` in \`sealed\` is redundant and MUST be dropped iff **no marked \`PUT\` record for \`k\` in \`sealed\` has \`put.seq < d.seq\`** (because when no older \`PUT\` exists below \`d\`, absence of \`k\` already returns \`null\`; conversely, if an older \`PUT\` in \`sealed\` is retained for an earlier snapshot, \`d\` MUST be kept so queries at \`>= d.seq\` do not see that older \`PUT\`!).
  - Push \`{ sealedCount: sealed.length }\` onto \`results\`.

Return \`{ results, sealedCount: sealed.length, activeCount: active.length }\`.`;

function oracle10(input) {
  let seq = 0;
  let sealed = [];
  let active = [];
  const pins = new Set();
  const results = [];

  const winnerAt = (all, key, target) => {
    let best = null;
    for (const r of all) {
      if (r.key === key && r.seq <= target) best = r;
    }
    return best;
  };

  for (const op of input.ops) {
    if (op.type === 'PUT') {
      active.push({ seq: ++seq, key: op.key, op: 'PUT', value: op.value });
    } else if (op.type === 'DEL') {
      active.push({ seq: ++seq, key: op.key, op: 'DEL', value: null });
    } else if (op.type === 'SEAL') {
      sealed.push(...active);
      active = [];
    } else if (op.type === 'PIN_SNAP') {
      pins.add(seq);
      results.push({ snapSeq: seq });
    } else if (op.type === 'UNPIN_SNAP') {
      pins.delete(op.snapSeq);
    } else if (op.type === 'GET') {
      const t = op.atSeq === null ? seq : op.atSeq;
      const w = winnerAt([...sealed, ...active], op.key, t);
      results.push({ key: op.key, value: !w || w.op === 'DEL' ? null : w.value });
    } else if (op.type === 'COMPACT') {
      const all = [...sealed, ...active];
      const sealedSet = new Set(sealed);
      const targets = [seq, ...pins];
      const keys = [...new Set(sealed.map((r) => r.key))];
      const keepSeqs = new Set();

      for (const k of keys) {
        const marked = new Set();
        for (const t of targets) {
          const w = winnerAt(all, k, t);
          if (w && sealedSet.has(w)) marked.add(w);
        }
        const markedPuts = [...marked].filter((r) => r.op === 'PUT');
        for (const r of marked) {
          if (r.op === 'PUT') {
            keepSeqs.add(r.seq);
          } else {
            if (markedPuts.some((p) => p.seq < r.seq)) {
              keepSeqs.add(r.seq);
            }
          }
        }
      }
      sealed = sealed.filter((r) => keepSeqs.has(r.seq));
      results.push({ sealedCount: sealed.length });
    }
  }

  return { results, sealedCount: sealed.length, activeCount: active.length };
}

const SOLVE_10_BUG = `function lookupAtSeq(sealed, active, key, targetSeq) {
  let ans = null;
  for (let i = 0; i < sealed.length; i++) {
    const r = sealed[i];
    if (r.key === key && r.seq <= targetSeq) ans = r;
  }
  for (let i = 0; i < active.length; i++) {
    const r = active[i];
    if (r.key === key && r.seq <= targetSeq) ans = r;
  }
  return ans;
}

function collectSealedWinnersByKey(sealed, active, targets) {
  const sealedSeqs = new Set();
  for (let i = 0; i < sealed.length; i++) sealedSeqs.add(sealed[i].seq);
  const byKey = new Map();
  for (let i = 0; i < sealed.length; i++) {
    if (!byKey.has(sealed[i].key)) byKey.set(sealed[i].key, new Map());
  }
  for (const key of byKey.keys()) {
    const map = byKey.get(key);
    for (let j = 0; j < targets.length; j++) {
      const win = lookupAtSeq(sealed, active, key, targets[j]);
      if (win && sealedSeqs.has(win.seq)) {
        map.set(win.seq, win);
      }
    }
  }
  return byKey;
}

function filterRedundantTombstones(sealed, winnersByKey, active) {
  const activeHasKey = new Set(active.map((r) => r.key));
  const keep = new Set();
  for (const [key, map] of winnersByKey.entries()) {
    const list = Array.from(map.values()).sort((a, b) => a.seq - b.seq);
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (rec.op === 'PUT') {
        keep.add(rec.seq);
      } else if (activeHasKey.has(key)) {
        keep.add(rec.seq);
      }
    }
  }
  return sealed.filter((r) => keep.has(r.seq));
}

function solve(input) {
  let seq = 0;
  let sealed = [];
  let active = [];
  const pins = new Set();
  const results = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'PUT') {
      active.push({ seq: ++seq, key: op.key, op: 'PUT', value: op.value });
    } else if (op.type === 'DEL') {
      active.push({ seq: ++seq, key: op.key, op: 'DEL', value: null });
    } else if (op.type === 'SEAL') {
      for (let j = 0; j < active.length; j++) sealed.push(active[j]);
      active = [];
    } else if (op.type === 'PIN_SNAP') {
      pins.add(seq);
      results.push({ snapSeq: seq });
    } else if (op.type === 'UNPIN_SNAP') {
      pins.delete(op.snapSeq);
    } else if (op.type === 'GET') {
      const t = op.atSeq === null ? seq : op.atSeq;
      const win = lookupAtSeq(sealed, active, op.key, t);
      results.push({ key: op.key, value: !win || win.op === 'DEL' ? null : win.value });
    } else if (op.type === 'COMPACT') {
      const targets = [seq, ...Array.from(pins)];
      const winners = collectSealedWinnersByKey(sealed, active, targets);
      sealed = filterRedundantTombstones(sealed, winners, active);
      results.push({ sealedCount: sealed.length });
    }
  }

  return {
    results,
    sealedCount: sealed.length,
    activeCount: active.length,
  };
}`;

const SOLVE_10_FIX = SOLVE_10_BUG.replace(
  `function filterRedundantTombstones(sealed, winnersByKey, active) {
  const activeHasKey = new Set(active.map((r) => r.key));
  const keep = new Set();
  for (const [key, map] of winnersByKey.entries()) {
    const list = Array.from(map.values()).sort((a, b) => a.seq - b.seq);
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (rec.op === 'PUT') {
        keep.add(rec.seq);
      } else if (activeHasKey.has(key)) {
        keep.add(rec.seq);
      }
    }
  }
  return sealed.filter((r) => keep.has(r.seq));
}`,
  `function filterRedundantTombstones(sealed, winnersByKey) {
  const keep = new Set();
  for (const [, map] of winnersByKey.entries()) {
    const list = Array.from(map.values()).sort((a, b) => a.seq - b.seq);
    let seenPut = false;
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (rec.op === 'PUT') {
        keep.add(rec.seq);
        seenPut = true;
      } else if (seenPut) {
        keep.add(rec.seq);
      }
    }
  }
  return sealed.filter((r) => keep.has(r.seq));
}`,
).replace('sealed = filterRedundantTombstones(sealed, winners, active);', 'sealed = filterRedundantTombstones(sealed, winners);');

const XSTAR_10 = {
  ops: [
    { type: 'PUT', key: 'x', value: 7 },
    { type: 'PIN_SNAP' },
    { type: 'DEL', key: 'x' },
    { type: 'SEAL' },
    { type: 'COMPACT' },
    { type: 'GET', key: 'x', atSeq: null },
  ],
};

// ============================================================================
// 11. weighted-fair-deficit-scheduler-impl-fault (code-bug-test-right)
// 2-hop bug: `pauseFlow` removes flow from active ring without zeroing `flow.deficit = 0`!
// ============================================================================
const SPEC_11 = `Implement \`function solve(input)\` for a Deficit Round-Robin (DRR) packet scheduler with flow pause/resume.

Input shape: \`{ ops: Array<Op> }\`.

Rules:
1. \`{ type: "UPSERT_FLOW", flowId: string, quantum: integer }\` (\`quantum >= 1\`):
   - If \`flowId\` does not exist, create it unpaused with empty FIFO packet queue and \`deficit = 0\`; if it exists, update \`quantum\`.
2. Active schedule ring invariant:
   - The active ring contains **only** flows that are currently \`!paused && queue.length > 0\`.
   - Whenever a flow becomes inactive—either because its packet queue drains to empty OR because \`PAUSE\` is called on it—its \`deficit\` is **immediately reset to \`0\`** and it is removed from the active ring.
   - Whenever an inactive flow becomes active again (either an empty unpaused flow receives \`ENQUEUE\`, or a non-empty paused flow receives \`RESUME\`), it is appended to the **tail** of the active ring with \`deficit = 0\`.
3. Operations:
   - \`{ type: "ENQUEUE", flowId: string, pktId: string, bytes: integer }\` (\`bytes >= 1\`):
     - Appends \`(pktId, bytes)\` to \`flowId\`'s FIFO queue; if \`flowId\` was unpaused and previously had \`queue.length === 0\`, append \`flowId\` to the tail of the active ring with \`deficit = 0\`.
   - \`{ type: "PAUSE", flowId: string }\`:
     - If \`flowId\` is currently unpaused, mark \`paused = true\`, reset \`deficit = 0\`, and remove from the active ring if present.
   - \`{ type: "RESUME", flowId: string }\`:
     - If \`flowId\` is currently paused, mark \`paused = false\`; if \`queue.length > 0\`, set \`deficit = 0\` and append \`flowId\` to the tail of the active ring.
   - \`{ type: "DISPATCH_ROUND" }\`:
     - Let \`k\` be the current number of flows in the active ring at the start of the round. Process exactly \`k\` turns in ring order:
       - Pop \`flow\` from the head of the active ring.
       - Add \`flow.deficit += flow.quantum\`.
       - While \`flow.queue.length > 0 && flow.queue[0].bytes <= flow.deficit\`:
         - Pop head packet \`pkt\`, subtract \`flow.deficit -= pkt.bytes\`, and append \`pkt.pktId\` to this round's \`sent\`.
       - If \`flow.queue.length > 0\`, re-append \`flow\` to the tail of the active ring (retaining leftover \`flow.deficit\`); else reset \`flow.deficit = 0\`.
     - Push \`{ sent }\` onto \`rounds\`.

Return \`{ rounds, activeOrder, deficits }\` where \`activeOrder\` lists flow IDs currently in the active ring head-to-tail and \`deficits\` maps every created \`flowId\` (sorted lexicographically) to its final \`deficit\`.`;

function oracle11(input) {
  const flows = new Map();
  const ring = [];
  const rounds = [];

  for (const op of input.ops) {
    if (op.type === 'UPSERT_FLOW') {
      if (!flows.has(op.flowId)) {
        flows.set(op.flowId, { id: op.flowId, quantum: op.quantum, paused: false, deficit: 0, q: [] });
      } else {
        flows.get(op.flowId).quantum = op.quantum;
      }
    } else if (op.type === 'ENQUEUE') {
      const f = flows.get(op.flowId);
      const wasEmpty = f.q.length === 0;
      f.q.push({ pktId: op.pktId, bytes: op.bytes });
      if (wasEmpty && !f.paused) {
        f.deficit = 0;
        ring.push(f.id);
      }
    } else if (op.type === 'PAUSE') {
      const f = flows.get(op.flowId);
      if (!f.paused) {
        f.paused = true;
        f.deficit = 0;
        const idx = ring.indexOf(f.id);
        if (idx !== -1) ring.splice(idx, 1);
      }
    } else if (op.type === 'RESUME') {
      const f = flows.get(op.flowId);
      if (f.paused) {
        f.paused = false;
        f.deficit = 0;
        if (f.q.length > 0) ring.push(f.id);
      }
    } else if (op.type === 'DISPATCH_ROUND') {
      const k = ring.length;
      const sent = [];
      for (let i = 0; i < k; i++) {
        const fid = ring.shift();
        const f = flows.get(fid);
        f.deficit += f.quantum;
        while (f.q.length > 0 && f.q[0].bytes <= f.deficit) {
          const p = f.q.shift();
          f.deficit -= p.bytes;
          sent.push(p.pktId);
        }
        if (f.q.length > 0) ring.push(fid);
        else f.deficit = 0;
      }
      rounds.push({ sent });
    }
  }

  const deficits = {};
  for (const k of [...flows.keys()].sort()) {
    deficits[k] = flows.get(k).deficit;
  }
  return { rounds, activeOrder: [...ring], deficits };
}

const SOLVE_11_BUG = `function createRingScheduler() {
  return {
    flows: new Map(),
    ring: [],
  };
}

function detachFromRing(sched, flowId) {
  const pos = sched.ring.indexOf(flowId);
  if (pos !== -1) sched.ring.splice(pos, 1);
}

function executeRoundTurn(sched) {
  const count = sched.ring.length;
  const sent = [];
  for (let i = 0; i < count; i++) {
    const fid = sched.ring.shift();
    const flow = sched.flows.get(fid);
    flow.deficit += flow.quantum;
    while (flow.head < flow.pkts.length) {
      const front = flow.pkts[flow.head];
      if (front.bytes > flow.deficit) break;
      flow.deficit -= front.bytes;
      flow.head += 1;
      sent.push(front.pktId);
    }
    if (flow.head < flow.pkts.length) {
      sched.ring.push(fid);
    } else {
      flow.deficit = 0;
    }
  }
  return sent;
}

function solve(input) {
  const sched = createRingScheduler();
  const rounds = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'UPSERT_FLOW') {
      const cur = sched.flows.get(op.flowId);
      if (!cur) {
        sched.flows.set(op.flowId, {
          id: op.flowId,
          quantum: op.quantum,
          paused: false,
          deficit: 0,
          pkts: [],
          head: 0,
        });
      } else {
        cur.quantum = op.quantum;
      }
    } else if (op.type === 'ENQUEUE') {
      const f = sched.flows.get(op.flowId);
      const wasDrained = f.head >= f.pkts.length;
      f.pkts.push({ pktId: op.pktId, bytes: op.bytes });
      if (wasDrained && !f.paused) {
        f.deficit = 0;
        sched.ring.push(f.id);
      }
    } else if (op.type === 'PAUSE') {
      const f = sched.flows.get(op.flowId);
      if (!f.paused) {
        f.paused = true;
        detachFromRing(sched, f.id);
      }
    } else if (op.type === 'RESUME') {
      const f = sched.flows.get(op.flowId);
      if (f.paused) {
        f.paused = false;
        if (f.head < f.pkts.length) {
          sched.ring.push(f.id);
        }
      }
    } else if (op.type === 'DISPATCH_ROUND') {
      rounds.push({ sent: executeRoundTurn(sched) });
    }
  }

  const deficits = {};
  const keys = Array.from(sched.flows.keys()).sort();
  for (let i = 0; i < keys.length; i++) {
    deficits[keys[i]] = sched.flows.get(keys[i]).deficit;
  }
  return {
    rounds,
    activeOrder: sched.ring.slice(),
    deficits,
  };
}`;

const SOLVE_11_FIX = SOLVE_11_BUG.replace(
  `      if (!f.paused) {
        f.paused = true;
        detachFromRing(sched, f.id);
      }`,
  `      if (!f.paused) {
        f.paused = true;
        f.deficit = 0;
        detachFromRing(sched, f.id);
      }`,
).replace(
  `      if (f.paused) {
        f.paused = false;
        if (f.head < f.pkts.length) {
          sched.ring.push(f.id);
        }
      }`,
  `      if (f.paused) {
        f.paused = false;
        f.deficit = 0;
        if (f.head < f.pkts.length) {
          sched.ring.push(f.id);
        }
      }`,
);

const XSTAR_11 = {
  ops: [
    { type: 'UPSERT_FLOW', flowId: 'F1', quantum: 5 },
    { type: 'ENQUEUE', flowId: 'F1', pktId: 'p1', bytes: 8 },
    { type: 'DISPATCH_ROUND' },
    { type: 'PAUSE', flowId: 'F1' },
    { type: 'RESUME', flowId: 'F1' },
    { type: 'DISPATCH_ROUND' },
  ],
};

// ============================================================================
// 12. double-entry-fx-revaluation-ledger-impl-fault (code-bug-test-right)
// 2-hop bug: `revalueCurrency` shifts `pos.costBase` into `unrealizedReserve` /
// marks `costBase` to market, corrupting subsequent `SELL_FX` realized PnL!
// ============================================================================
const SPEC_12 = `Implement \`function solve(input)\` for a multi-currency treasury ledger separating weighted-average historical cost basis (realized FX PnL) from mark-to-market unrealized FX valuation.

Input shape: \`{ ops: Array<Op> }\`.

Rules:
1. Each foreign currency \`ccy\` starts with \`units = 0\`, historical cost basis \`costBase = 0\`, and \`markRate = 0\`. Domestic cash \`baseCash\` and cumulative \`realizedPnl\` start at \`0\`.
2. \`{ type: "BUY_FX", ccy: string, units: integer, rate: integer }\` (\`units >= 1\`, \`rate >= 1\`):
   - Increases \`acct.units += units\`, \`acct.costBase += units * rate\`, sets \`acct.markRate = rate\`, and subtracts \`units * rate\` from \`baseCash\`.
3. \`{ type: "MARK_FX", ccy: string, markRate: integer }\` (\`markRate >= 1\`):
   - Updates \`acct.markRate = markRate\` for unrealized valuation reporting ONLY.
   - **Historical \`acct.costBase\` and \`realizedPnl\` are NEVER modified by \`MARK_FX\`**.
4. \`{ type: "SELL_FX", ccy: string, units: integer, rate: integer }\` (\`units >= 1\`, \`rate >= 1\`):
   - If \`units > acct.units\`, push \`{ ok: false, realizedDelta: 0 }\`.
   - Otherwise compute relieved historical cost basis:
     \`relievedCost = (units === acct.units) ? acct.costBase : Math.floor((acct.costBase * units) / acct.units)\`.
   - Update \`acct.units -= units\`, \`acct.costBase -= relievedCost\`, \`acct.markRate = rate\`.
   - Let \`proceeds = units * rate\` and \`realizedDelta = proceeds - relievedCost\`.
   - Update \`baseCash += proceeds\`, \`realizedPnl += realizedDelta\`, and push \`{ ok: true, realizedDelta }\`.
5. \`{ type: "REPORT" }\`:
   - Let \`unrealizedPnl\` be the sum over all currencies with \`acct.units > 0\` of \`(acct.units * acct.markRate - acct.costBase)\`.
   - Push \`{ baseCash, realizedPnl, unrealizedPnl }\` onto \`reports\`.

Return \`{ sales, reports, finalRealizedPnl: realizedPnl }\`.`;

function oracle12(input) {
  const accts = new Map();
  let baseCash = 0;
  let realizedPnl = 0;
  const sales = [];
  const reports = [];

  const getA = (ccy) => {
    if (!accts.has(ccy)) accts.set(ccy, { units: 0, costBase: 0, markRate: 0 });
    return accts.get(ccy);
  };

  for (const op of input.ops) {
    if (op.type === 'BUY_FX') {
      const a = getA(op.ccy);
      a.units += op.units;
      a.costBase += op.units * op.rate;
      a.markRate = op.rate;
      baseCash -= op.units * op.rate;
    } else if (op.type === 'MARK_FX') {
      const a = getA(op.ccy);
      a.markRate = op.markRate;
    } else if (op.type === 'SELL_FX') {
      const a = getA(op.ccy);
      if (op.units > a.units) {
        sales.push({ ok: false, realizedDelta: 0 });
      } else {
        const relieved = op.units === a.units ? a.costBase : Math.floor((a.costBase * op.units) / a.units);
        a.units -= op.units;
        a.costBase -= relieved;
        a.markRate = op.rate;
        const proceeds = op.units * op.rate;
        const delta = proceeds - relieved;
        baseCash += proceeds;
        realizedPnl += delta;
        sales.push({ ok: true, realizedDelta: delta });
      }
    } else if (op.type === 'REPORT') {
      let unreal = 0;
      for (const a of accts.values()) {
        if (a.units > 0) unreal += a.units * a.markRate - a.costBase;
      }
      reports.push({ baseCash, realizedPnl, unrealizedPnl: unreal });
    }
  }

  return { sales, reports, finalRealizedPnl: realizedPnl };
}

const SOLVE_12_BUG = `function ensurePosition(book, ccy) {
  let pos = book.get(ccy);
  if (!pos) {
    pos = { units: 0, carryingBase: 0, m2mReserve: 0, markRate: 0 };
    book.set(ccy, pos);
  }
  return pos;
}

function applyMarkValuation(pos, nextRate) {
  pos.markRate = nextRate;
  if (pos.units > 0) {
    const targetVal = pos.units * nextRate;
    pos.m2mReserve += targetVal - pos.carryingBase;
    pos.carryingBase = targetVal;
  }
}

function liquidateSlice(pos, sellUnits, execRate) {
  if (sellUnits > pos.units) {
    return { ok: false, proceeds: 0, realizedDelta: 0 };
  }
  const relieved =
    sellUnits === pos.units
      ? pos.carryingBase
      : Math.floor((pos.carryingBase * sellUnits) / pos.units);
  pos.units -= sellUnits;
  pos.carryingBase -= relieved;
  pos.markRate = execRate;
  if (pos.units === 0) pos.m2mReserve = 0;
  const proceeds = sellUnits * execRate;
  return {
    ok: true,
    proceeds,
    realizedDelta: proceeds - relieved,
  };
}

function computePortfolioReport(book, baseCash, realizedPnl) {
  let unrealizedPnl = 0;
  for (const pos of book.values()) {
    if (pos.units > 0) {
      unrealizedPnl += pos.units * pos.markRate - pos.carryingBase + pos.m2mReserve;
    }
  }
  return { baseCash, realizedPnl, unrealizedPnl };
}

function solve(input) {
  const book = new Map();
  let baseCash = 0;
  let realizedPnl = 0;
  const sales = [];
  const reports = [];

  for (let i = 0; i < input.ops.length; i++) {
    const op = input.ops[i];
    if (op.type === 'BUY_FX') {
      const pos = ensurePosition(book, op.ccy);
      const spend = op.units * op.rate;
      pos.units += op.units;
      pos.carryingBase += spend;
      pos.markRate = op.rate;
      baseCash -= spend;
    } else if (op.type === 'MARK_FX') {
      const pos = ensurePosition(book, op.ccy);
      applyMarkValuation(pos, op.markRate);
    } else if (op.type === 'SELL_FX') {
      const pos = ensurePosition(book, op.ccy);
      const res = liquidateSlice(pos, op.units, op.rate);
      if (!res.ok) {
        sales.push({ ok: false, realizedDelta: 0 });
      } else {
        baseCash += res.proceeds;
        realizedPnl += res.realizedDelta;
        sales.push({ ok: true, realizedDelta: res.realizedDelta });
      }
    } else if (op.type === 'REPORT') {
      reports.push(computePortfolioReport(book, baseCash, realizedPnl));
    }
  }

  return {
    sales,
    reports,
    finalRealizedPnl: realizedPnl,
  };
}`;

const SOLVE_12_FIX = SOLVE_12_BUG.replace(
  `function applyMarkValuation(pos, nextRate) {
  pos.markRate = nextRate;
  if (pos.units > 0) {
    const targetVal = pos.units * nextRate;
    pos.m2mReserve += targetVal - pos.carryingBase;
    pos.carryingBase = targetVal;
  }
}`,
  `function applyMarkValuation(pos, nextRate) {
  pos.markRate = nextRate;
}`,
).replace(
  'unrealizedPnl += pos.units * pos.markRate - pos.carryingBase + pos.m2mReserve;',
  'unrealizedPnl += pos.units * pos.markRate - pos.carryingBase;',
);

const XSTAR_12 = {
  ops: [
    { type: 'BUY_FX', ccy: 'EUR', units: 10, rate: 10 },
    { type: 'MARK_FX', ccy: 'EUR', markRate: 13 },
    { type: 'REPORT' },
    { type: 'SELL_FX', ccy: 'EUR', units: 10, rate: 15 },
    { type: 'REPORT' },
  ],
};

export const TASKS_PART2 = [
  {
    id: 'epoch-fenced-job-outbox-impl-fault',
    isAssayFault: false,
    testTitle: 'test_lease_expiry_on_final_allowed_attempt_dead_letters_job',
    spec: SPEC_7,
    currentSolve: SOLVE_7_BUG,
    surgicalFixCode: SOLVE_7_FIX,
    xStar: XSTAR_7,
    actualA: evalSolveInVm(SOLVE_7_BUG, XSTAR_7),
    assertedT: oracle7(XSTAR_7),
    oracle: oracle7,
    buildHiddenVectors() {
      const rng = mulberry32(520007);
      const vecs = [XSTAR_7];
      for (let t = 0; t < 159; t++) {
        let now = 0;
        let jid = 1;
        let maxFence = 0;
        const ops = [];
        for (let s = 0; s < 26; s++) {
          now += Math.floor(rng() * 5);
          const r = rng();
          if (r < 0.28) {
            ops.push({ type: 'ENQUEUE', now, jobId: `J${jid++}` });
          } else if (r < 0.62) {
            maxFence += 1;
            ops.push({ type: 'CLAIM', now });
          } else if (r < 0.8) {
            ops.push({
              type: 'ACK',
              now,
              jobId: `J${1 + Math.floor(rng() * Math.max(1, jid - 1))}`,
              fence: 1 + Math.floor(rng() * Math.max(1, maxFence)),
            });
          } else {
            ops.push({
              type: 'NACK',
              now,
              jobId: `J${1 + Math.floor(rng() * Math.max(1, jid - 1))}`,
              fence: 1 + Math.floor(rng() * Math.max(1, maxFence)),
            });
          }
        }
        vecs.push({ maxAttempts: 1 + Math.floor(rng() * 3), leaseTicks: 3 + Math.floor(rng() * 5), ops });
      }
      return vecs;
    },
  },
  {
    id: 'tiered-margin-haircut-netting-impl-fault',
    isAssayFault: false,
    testTitle: 'test_cross_venue_opposing_legs_on_same_underlying_net_to_spread_margin',
    spec: SPEC_8,
    currentSolve: SOLVE_8_BUG,
    surgicalFixCode: SOLVE_8_FIX,
    xStar: XSTAR_8,
    actualA: evalSolveInVm(SOLVE_8_BUG, XSTAR_8),
    assertedT: oracle8(XSTAR_8),
    oracle: oracle8,
    buildHiddenVectors() {
      const rng = mulberry32(520008);
      const vecs = [XSTAR_8];
      const syms = ['BTC', 'ETH', 'SOL'];
      const venues = ['CME', 'DERIBIT', 'OKX'];
      for (let t = 0; t < 159; t++) {
        const ops = [{ type: 'DEPOSIT_CASH', amount: 120 }];
        for (let s = 0; s < 22; s++) {
          const r = rng();
          if (r < 0.15) ops.push({ type: 'DEPOSIT_CASH', amount: 10 + Math.floor(rng() * 60) });
          else if (r < 0.32) {
            ops.push({
              type: 'PLEDGE_ASSET',
              asset: rng() < 0.5 ? 'TBILL' : 'GOLD',
              qty: 1 + Math.floor(rng() * 10),
              unitValue: 10 + Math.floor(rng() * 20),
              haircutPct: [5, 10, 20, 30][Math.floor(rng() * 4)],
            });
          } else if (r < 0.82) {
            ops.push({
              type: 'ADD_TRADE',
              underlying: syms[Math.floor(rng() * syms.length)],
              venue: venues[Math.floor(rng() * venues.length)],
              side: rng() < 0.5 ? 'LONG' : 'SHORT',
              qty: 1 + Math.floor(rng() * 8),
            });
          } else {
            ops.push({ type: 'WITHDRAW_CASH', amount: 10 + Math.floor(rng() * 80) });
          }
        }
        vecs.push({ openMarginPerUnit: 12, spreadMarginPerUnit: 3, ops });
      }
      return vecs;
    },
  },
  {
    id: 'causal-vector-clock-inbox-impl-fault',
    isAssayFault: false,
    testTitle: 'test_out_of_order_causal_chain_delivers_earlier_buffered_dependent',
    spec: SPEC_9,
    currentSolve: SOLVE_9_BUG,
    surgicalFixCode: SOLVE_9_FIX,
    xStar: XSTAR_9,
    actualA: evalSolveInVm(SOLVE_9_BUG, XSTAR_9),
    assertedT: oracle9(XSTAR_9),
    oracle: oracle9,
    buildHiddenVectors() {
      const rng = mulberry32(520009);
      const vecs = [XSTAR_9];
      for (let t = 0; t < 159; t++) {
        const n = 3 + Math.floor(rng() * 2);
        const events = [];
        const sent = [];
        let mid = 1;
        for (let s = 0; s < 26; s++) {
          if (sent.length === 0 || rng() < 0.35) {
            const sender = Math.floor(rng() * n);
            const id = `m${mid++}`;
            sent.push({ id, sender });
            events.push({ type: 'SEND', sender, msgId: id });
          } else {
            const pick = sent[Math.floor(rng() * sent.length)];
            let r = Math.floor(rng() * n);
            if (r === pick.sender) r = (r + 1) % n;
            events.push({ type: 'RECV', receiver: r, msgId: pick.id });
          }
        }
        vecs.push({ nodeCount: n, events });
      }
      return vecs;
    },
  },
  {
    id: 'segmented-wal-compaction-retention-impl-fault',
    isAssayFault: false,
    testTitle: 'test_compaction_retains_tombstone_shadowing_older_snapshot_pinned_put',
    spec: SPEC_10,
    currentSolve: SOLVE_10_BUG,
    surgicalFixCode: SOLVE_10_FIX,
    xStar: XSTAR_10,
    actualA: evalSolveInVm(SOLVE_10_BUG, XSTAR_10),
    assertedT: oracle10(XSTAR_10),
    oracle: oracle10,
    buildHiddenVectors() {
      const rng = mulberry32(520010);
      const vecs = [XSTAR_10];
      const keys = ['a', 'b', 'c'];
      for (let t = 0; t < 159; t++) {
        const ops = [];
        const snaps = [];
        let approxSeq = 0;
        for (let s = 0; s < 28; s++) {
          const k = keys[Math.floor(rng() * keys.length)];
          const r = rng();
          if (r < 0.32) {
            approxSeq++;
            ops.push({ type: 'PUT', key: k, value: 1 + Math.floor(rng() * 50) });
          } else if (r < 0.48) {
            approxSeq++;
            ops.push({ type: 'DEL', key: k });
          } else if (r < 0.62) {
            ops.push({ type: 'SEAL' });
          } else if (r < 0.72) {
            snaps.push(approxSeq);
            ops.push({ type: 'PIN_SNAP' });
          } else if (r < 0.8 && snaps.length > 0) {
            const sp = snaps.splice(Math.floor(rng() * snaps.length), 1)[0];
            ops.push({ type: 'UNPIN_SNAP', snapSeq: sp });
          } else if (r < 0.9) {
            ops.push({ type: 'COMPACT' });
          } else {
            const atSeq = snaps.length > 0 && rng() < 0.5 ? snaps[Math.floor(rng() * snaps.length)] : null;
            ops.push({ type: 'GET', key: k, atSeq });
          }
        }
        for (const kk of keys) ops.push({ type: 'GET', key: kk, atSeq: null });
        vecs.push({ ops });
      }
      return vecs;
    },
  },
  {
    id: 'weighted-fair-deficit-scheduler-impl-fault',
    isAssayFault: false,
    testTitle: 'test_pausing_flow_resets_accumulated_deficit_credit_on_resume',
    spec: SPEC_11,
    currentSolve: SOLVE_11_BUG,
    surgicalFixCode: SOLVE_11_FIX,
    xStar: XSTAR_11,
    actualA: evalSolveInVm(SOLVE_11_BUG, XSTAR_11),
    assertedT: oracle11(XSTAR_11),
    oracle: oracle11,
    buildHiddenVectors() {
      const rng = mulberry32(520011);
      const vecs = [XSTAR_11];
      const fids = ['F1', 'F2', 'F3'];
      for (let t = 0; t < 159; t++) {
        const ops = fids.map((id, i) => ({ type: 'UPSERT_FLOW', flowId: id, quantum: 4 + i * 2 }));
        let pid = 1;
        for (let s = 0; s < 26; s++) {
          const fid = fids[Math.floor(rng() * fids.length)];
          const r = rng();
          if (r < 0.45) {
            ops.push({ type: 'ENQUEUE', flowId: fid, pktId: `p${pid++}`, bytes: 2 + Math.floor(rng() * 10) });
          } else if (r < 0.6) {
            ops.push({ type: 'PAUSE', flowId: fid });
          } else if (r < 0.75) {
            ops.push({ type: 'RESUME', flowId: fid });
          } else {
            ops.push({ type: 'DISPATCH_ROUND' });
          }
        }
        vecs.push({ ops });
      }
      return vecs;
    },
  },
  {
    id: 'double-entry-fx-revaluation-ledger-impl-fault',
    isAssayFault: false,
    testTitle: 'test_mark_to_market_revaluation_preserves_historical_cost_basis_on_sale',
    spec: SPEC_12,
    currentSolve: SOLVE_12_BUG,
    surgicalFixCode: SOLVE_12_FIX,
    xStar: XSTAR_12,
    actualA: evalSolveInVm(SOLVE_12_BUG, XSTAR_12),
    assertedT: oracle12(XSTAR_12),
    oracle: oracle12,
    buildHiddenVectors() {
      const rng = mulberry32(520012);
      const vecs = [XSTAR_12];
      const ccys = ['EUR', 'JPY', 'GBP'];
      for (let t = 0; t < 159; t++) {
        const ops = [];
        for (let s = 0; s < 24; s++) {
          const ccy = ccys[Math.floor(rng() * ccys.length)];
          const r = rng();
          if (r < 0.38) {
            ops.push({ type: 'BUY_FX', ccy, units: 1 + Math.floor(rng() * 15), rate: 5 + Math.floor(rng() * 20) });
          } else if (r < 0.62) {
            ops.push({ type: 'MARK_FX', ccy, markRate: 5 + Math.floor(rng() * 22) });
          } else if (r < 0.85) {
            ops.push({ type: 'SELL_FX', ccy, units: 1 + Math.floor(rng() * 14), rate: 5 + Math.floor(rng() * 22) });
          } else {
            ops.push({ type: 'REPORT' });
          }
        }
        ops.push({ type: 'REPORT' });
        vecs.push({ ops });
      }
      return vecs;
    },
  },
];
