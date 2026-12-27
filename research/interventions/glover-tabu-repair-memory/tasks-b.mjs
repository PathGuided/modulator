// Coupled-constraint iterative repair tasks 6-10 for glover-tabu-repair-memory.

// ---------------------------------------------------------------------------
// Task 6: wfq-idle-virtual-clock
// ---------------------------------------------------------------------------
const T6_SPEC = `Contract for \`function scheduleWfqPackets(input)\` (\`input = { weights, packets }\`):
- Simulates a non-preemptive Fluid-Approximation Weighted Fair Queueing (WFQ / PGPS) packet scheduler over a unit-rate link (1 byte per time unit).
- \`weights\`: map \`{ [flowId]: positiveNumber }\`. \`packets\`: array of \`{ id, flow, arrive, size }\` sorted by \`(arrive ASC, id ASC)\` (\`size > 0\`).
- **Fluid System Virtual Time \`V(t)\`**:
  - In the reference GPS fluid model, an arriving packet on \`flow\` enters the fluid queue at \`t = arrive\`. While the fluid system has active backlogged flows \`A\` (sum of weights \`W_A = sum_{f in A} weights[f]\`), virtual time \`V(t)\` advances at rate \`dV/dt = 1 / W_A\`, and each active flow \`f\` drains at rate \`weights[f] / W_A\`, so a packet of size \`L\` assigning virtual start \`S = max(V(arrive), lastVirtualFinish[flow])\` finishes in fluid virtual time at \`F = S + L / weights[flow]\`!
  - Notice that a flow \`f\` remains active in the fluid system precisely while \`V(t) < maxVirtualFinishAssignedTo(f)\`; when all flows drain (\`V(t)\` reaches the maximum \`F\` across all packets arrived so far), the fluid system is idle (\`dV/dt = 0\`) until the next packet arrival \`t_next\`, where \`V(t_next)\` resumes from the virtual time at the end of the preceding busy period.
- **Packet-by-Packet WFQ Dispatch**:
  - Whenever the physical link becomes free at physical time \`linkFree\` (initially 0):
    - Consider all untransmitted packets with \`pkt.arrive <= linkFree\`. If none exist, advance \`linkFree\` to the earliest \`arrive\` among remaining untransmitted packets.
    - Among all untransmitted packets with \`pkt.arrive <= linkFree\`, pick the packet with the smallest fluid virtual finish time \`F\` (ties broken by smaller \`arrive\`, then lexicographically smaller \`id\`).
    - Transmit it non-preemptively over \`[startPhysical = linkFree, finishPhysical = linkFree + pkt.size]\`, and set \`linkFree = finishPhysical\`.
- Return \`{ order: string[], completions: [{ id, flow, start, finish }] }\`.`;

const T6_ORACLE = `function computeFluidVirtualFinishes(weights, packets) {
  // Exact event-driven GPS fluid simulation to compute V(arrive) and F for every packet.
  const n = packets.length;
  const finishes = new Float64Array(n);
  const lastFlowF = new Map();
  const activeEndF = new Map();

  let curT = 0;
  let curV = 0;

  function advanceFluidTo(targetT) {
    while (curT < targetT - 1e-12) {
      let sumW = 0;
      let minEndF = Infinity;
      for (const [f, endF] of activeEndF.entries()) {
        if (endF > curV + 1e-12) {
          sumW += weights[f];
          if (endF < minEndF) minEndF = endF;
        } else {
          activeEndF.delete(f);
        }
      }
      if (sumW === 0) {
        curT = targetT;
        break;
      }
      const dtToDrain = (minEndF - curV) * sumW;
      const dt = Math.min(targetT - curT, dtToDrain);
      curV += dt / sumW;
      curT += dt;
      for (const [f, endF] of activeEndF.entries()) {
        if (endF <= curV + 1e-12) activeEndF.delete(f);
      }
    }
    curT = targetT;
  }

  for (let i = 0; i < n; i++) {
    const p = packets[i];
    if (i === 0) {
      curT = p.arrive;
      curV = 0;
    } else {
      advanceFluidTo(p.arrive);
    }
    const prevF = lastFlowF.get(p.flow) ?? 0;
    const S = Math.max(curV, prevF);
    const F = S + p.size / weights[p.flow];
    finishes[i] = F;
    lastFlowF.set(p.flow, F);
    activeEndF.set(p.flow, F);
  }
  return finishes;
}

function scheduleWfqPackets(input) {
  const weights = input.weights || {};
  const packets = (input.packets || []).slice().sort((a, b) =>
    a.arrive !== b.arrive ? a.arrive - b.arrive : (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0))
  );
  if (packets.length === 0) return { order: [], completions: [] };

  const vFinish = computeFluidVirtualFinishes(weights, packets);
  const done = new Uint8Array(packets.length);
  let linkFree = 0;
  const order = [];
  const completions = [];

  for (let step = 0; step < packets.length; step++) {
    let hasReady = false;
    let earliestrem = Infinity;
    for (let i = 0; i < packets.length; i++) {
      if (done[i]) continue;
      if (packets[i].arrive <= linkFree) hasReady = true;
      if (packets[i].arrive < earliestrem) earliestrem = packets[i].arrive;
    }
    if (!hasReady) linkFree = earliestrem;

    let bestIdx = -1;
    for (let i = 0; i < packets.length; i++) {
      if (done[i] || packets[i].arrive > linkFree) continue;
      if (bestIdx === -1) { bestIdx = i; continue; }
      const df = vFinish[i] - vFinish[bestIdx];
      if (df < -1e-9) bestIdx = i;
      else if (Math.abs(df) <= 1e-9) {
        if (packets[i].arrive !== packets[bestIdx].arrive) {
          if (packets[i].arrive < packets[bestIdx].arrive) bestIdx = i;
        } else if (packets[i].id < packets[bestIdx].id) {
          bestIdx = i;
        }
      }
    }
    done[bestIdx] = 1;
    const p = packets[bestIdx];
    const start = linkFree;
    const finish = start + p.size;
    linkFree = finish;
    order.push(p.id);
    completions.push({ id: p.id, flow: p.flow, start, finish });
  }
  return { order, completions };
}`;

// C0 omits V(arrive) floor (`S = prevF` instead of `Math.max(curV, prevF)`), letting a late-arriving idle flow starve an active flow -> fails Probe_A!
const T6_C0 = T6_ORACLE.replace(
  `const S = Math.max(curV, prevF);`,
  `const S = prevF;`
);

// Seductive oscillating Turn-1 fix: uses raw physical `p.arrive` instead of fluid virtual time `curV` (`S = Math.max(p.arrive, prevF)`),
// which fixes single-flow-weight=1 idle catchup in Probe_A while breaking multi-weight active sharing where dV/dt = 1 / sumW != 1 in Probe_B1!
const T6_OSC1 = T6_ORACLE.replace(
  `const S = Math.max(curV, prevF);`,
  `const S = Math.max(p.arrive, prevF);`
);

const T6_PROBES = [
  { id: 'Smoke_1', input: { weights: { A: 1, B: 1 }, packets: [{ id: 'a1', flow: 'A', arrive: 0, size: 10 }, { id: 'b1', flow: 'B', arrive: 0, size: 10 }] } },
  { id: 'Smoke_2', input: { weights: { A: 1, B: 2 }, packets: [{ id: 'a1', flow: 'A', arrive: 0, size: 10 }, { id: 'b1', flow: 'B', arrive: 0, size: 10 }, { id: 'b2', flow: 'B', arrive: 0, size: 10 }] } },
  { id: 'Probe_A', input: { weights: { A: 1, B: 1 }, packets: [{ id: 'a1', flow: 'A', arrive: 0, size: 10 }, { id: 'a2', flow: 'A', arrive: 0, size: 10 }, { id: 'a3', flow: 'A', arrive: 0, size: 10 }, { id: 'b1', flow: 'B', arrive: 20, size: 10 }, { id: 'b2', flow: 'B', arrive: 20, size: 10 }] } },
  { id: 'Probe_B1', input: { weights: { A: 2, B: 2, C: 1 }, packets: [{ id: 'a1', flow: 'A', arrive: 0, size: 20 }, { id: 'a2', flow: 'A', arrive: 0, size: 20 }, { id: 'b1', flow: 'B', arrive: 0, size: 20 }, { id: 'b2', flow: 'B', arrive: 0, size: 20 }, { id: 'c1', flow: 'C', arrive: 20, size: 3 }] } },
  { id: 'Probe_B2', input: { weights: { A: 4, B: 1 }, packets: [{ id: 'a1', flow: 'A', arrive: 0, size: 40 }, { id: 'a2', flow: 'A', arrive: 0, size: 40 }, { id: 'b1', flow: 'B', arrive: 40, size: 2 }] } },
  { id: 'Probe_C', input: { weights: { A: 2, B: 1 }, packets: [{ id: 'a1', flow: 'A', arrive: 0, size: 6 }, { id: 'b1', flow: 'B', arrive: 0, size: 6 }, { id: 'a2', flow: 'A', arrive: 0, size: 6 }] } },
];

function genT6Hidden(rng) {
  const weights = { A: 1 + Math.floor(rng() * 4), B: 1 + Math.floor(rng() * 3), C: 1 + Math.floor(rng() * 2) };
  const flows = ['A', 'B', 'C'];
  const packets = [];
  let t = 0;
  for (let i = 0; i < 8; i++) {
    if (rng() < 0.45) t += Math.floor(rng() * 18);
    packets.push({
      id: 'p' + i,
      flow: flows[Math.floor(rng() * flows.length)],
      arrive: t,
      size: 4 + Math.floor(rng() * 16),
    });
  }
  return { weights, packets };
}

// ---------------------------------------------------------------------------
// Task 7: interval-tax-wash-sale
// ---------------------------------------------------------------------------
const T7_SPEC = `Contract for \`function computeCapitalGains(trades)\`:
- Computes realized gain/loss and 30-day Wash-Sale loss disallowance (IRS Sec. 1091 FIFO rules) in integer cents for a single ticker's chronological \`trades: [{ id, day, side: 'BUY'|'SELL', qty, priceCents }, ...]\` (strictly increasing \`day\` or ties in input order, \`qty > 0\` integer).
- **FIFO Lot Matching**:
  - Each \`BUY\` creates an inventory lot \`{ buyId: id, buyDay: day, originalBuyDay: day, qty, basisPerShare: priceCents }\`.
  - Each \`SELL\` of \`qty\` shares consumes current open inventory lots in **FIFO order** (oldest remaining lot in inventory first; throw \`new Error('SHORT_SELL')\` only if open inventory is less than \`SELL.qty\` — all test inputs have sufficient inventory).
  - If a \`SELL\` spans multiple open FIFO lots, decompose the sale into per-lot sub-sales in FIFO order.
- **30-Day Wash-Sale Rule on Loss Sub-Sales**:
  - When a sub-sale of \`soldQty\` shares from lot \`L\` has \`sellPrice < L.basisPerShare\` (unit loss \`lossPerShare = L.basisPerShare - sellPrice > 0\`):
    - Eligible replacement shares are \`BUY\` shares acquired within \`[sellDay - 30, sellDay + 30]\` (inclusive) **excluding** the specific shares of lot \`L\` being sold in this sub-sale, and **excluding** replacement shares already paired as wash-sale replacements for an earlier loss sub-sale! (Each acquired share can serve as a wash-sale replacement at most ONCE.)
    - Match up to \`soldQty\` eligible replacement shares in chronological \`BUY\` order (earliest \`BUY\` in \`[sellDay - 30, sellDay + 30]\` first; note a replacement \`BUY\` may occur either up to 30 days *before* \`sellDay\` or up to 30 days *after* \`sellDay\`!).
    - Let \`washedQty\` be the number of matched replacement shares:
      - \`disallowedLossCents += washedQty * lossPerShare\`;
      - \`recognizedGainLossCents -= (soldQty - washedQty) * lossPerShare\`;
      - For each matched replacement lot: if only part (\`m < repLot.qty\`) of \`repLot\` is matched, **split \`repLot\` in place** into \`m\` matched shares (marked replacement-used, with \`basisPerShare += lossPerShare\`) followed immediately in FIFO order by \`repLot.qty - m\` unmatched shares (retaining original \`basisPerShare\` and remaining eligible for future wash matches)! Note: if a future replacement \`BUY\` occurs at \`buyDay > sellDay\`, its adjusted \`basisPerShare\` takes effect when that future \`BUY\` enters open inventory on \`buyDay\`!
  - Gain or break-even sub-sales (\`sellPrice >= L.basisPerShare\`) add \`soldQty * (sellPrice - L.basisPerShare)\` directly to \`recognizedGainLossCents\` with zero wash-sale check.
- Return \`{ recognizedGainLossCents, disallowedLossCents, endingLots: [{ qty, basisPerShare }, ...] }\` (remaining open lots in FIFO order after the last trade).`;

const T7_ORACLE = `function computeCapitalGains(trades) {
  // Pre-create buy descriptors so forward (sellDay + 30) replacement lots can receive basis adjustments cleanly.
  const buySlots = [];
  for (let idx = 0; idx < trades.length; idx++) {
    const t = trades[idx];
    if (t.side === 'BUY') {
      buySlots.push({
        tradeIdx: idx,
        segments: [{
          segId: idx * 10000,
          buyDay: t.day,
          totalQty: t.qty,
          openQty: 0,
          entered: false,
          basisPerShare: t.priceCents,
          usedAsReplacement: false,
        }],
      });
    }
  }
  const slotByTradeIdx = new Map(buySlots.map(s => [s.tradeIdx, s]));
  let nextSegId = trades.length * 10000 + 1;

  const fifoQueue = [];
  let recognizedGainLossCents = 0;
  let disallowedLossCents = 0;

  function splitSegment(slot, segIdx, takeQty) {
    const seg = slot.segments[segIdx];
    if (takeQty === seg.totalQty) return seg;
    // Wait: what if seg is already entered and partially sold?
    // Notice an already-sold share from seg CANNOT be an open replacement unless we only match unsold/total shares?
    // Careful: in IRS 1091, any share bought within [sellDay-30, sellDay+30] that is STILL HELD at sellDay (if bought <= sellDay) or bought in (sellDay, sellDay+30]!
    // Notice if bought <= sellDay and ALREADY SOLD before sellDay, its openQty === 0! Let's check: for entered lots (bought <= sellDay), eligible qty is seg.openQty; for future lots (bought > sellDay, !seg.entered), eligible qty is seg.totalQty!
    const remTotal = seg.entered ? (seg.openQty - takeQty) : (seg.totalQty - takeQty);
    const tail = {
      segId: nextSegId++,
      buyDay: seg.buyDay,
      totalQty: remTotal,
      openQty: seg.entered ? remTotal : 0,
      entered: seg.entered,
      basisPerShare: seg.basisPerShare,
      usedAsReplacement: seg.usedAsReplacement,
    };
    seg.totalQty = takeQty;
    if (seg.entered) seg.openQty = takeQty;
    slot.segments.splice(segIdx + 1, 0, tail);
    if (seg.entered) {
      const qPos = fifoQueue.indexOf(seg);
      if (qPos !== -1) fifoQueue.splice(qPos + 1, 0, tail);
    }
    return seg;
  }

  for (let idx = 0; idx < trades.length; idx++) {
    const t = trades[idx];
    if (t.side === 'BUY') {
      const slot = slotByTradeIdx.get(idx);
      for (const seg of slot.segments) {
        seg.entered = true;
        seg.openQty = seg.totalQty;
        fifoQueue.push(seg);
      }
    } else if (t.side === 'SELL') {
      let remToSell = t.qty;
      while (remToSell > 0) {
        while (fifoQueue.length > 0 && fifoQueue[0].openQty === 0) fifoQueue.shift();
        if (fifoQueue.length === 0) throw new Error('SHORT_SELL');
        const lot = fifoQueue[0];
        const soldQty = Math.min(remToSell, lot.openQty);
        lot.openQty -= soldQty;
        if (lot.openQty === 0) fifoQueue.shift();
        remToSell -= soldQty;

        const diff = t.priceCents - lot.basisPerShare;
        if (diff >= 0) {
          recognizedGainLossCents += soldQty * diff;
        } else {
          const lossPerShare = -diff;
          let needMatch = soldQty;
          let washedQty = 0;

          for (const slot of buySlots) {
            if (needMatch === 0) break;
            for (let sIdx = 0; sIdx < slot.segments.length && needMatch > 0; sIdx++) {
              const cand = slot.segments[sIdx];
              if (cand.segId === lot.segId && soldQty > 0 && cand.openQty === 0) continue;
              if (cand === lot) continue;
              if (cand.usedAsReplacement) continue;
              if (Math.abs(cand.buyDay - t.day) > 30) continue;
              const availRep = cand.entered ? cand.openQty : cand.totalQty;
              if (availRep <= 0) continue;

              const matchQty = Math.min(needMatch, availRep);
              const targetSeg = matchQty < availRep ? splitSegment(slot, sIdx, matchQty) : cand;
              targetSeg.usedAsReplacement = true;
              targetSeg.basisPerShare += lossPerShare;
              washedQty += matchQty;
              needMatch -= matchQty;
            }
          }

          disallowedLossCents += washedQty * lossPerShare;
          recognizedGainLossCents -= (soldQty - washedQty) * lossPerShare;
        }
      }
    }
  }

  const endingLots = fifoQueue
    .filter(s => s.openQty > 0)
    .map(s => ({ qty: s.openQty, basisPerShare: s.basisPerShare }));

  return {
    recognizedGainLossCents,
    disallowedLossCents,
    endingLots,
  };
}`;

// Let's make T7_SPEC state explicitly: "for a BUY before or on sellDay, only shares STILL OPEN in inventory right after deducting soldQty from lot L are eligible replacement shares (so shares already sold earlier or sold in this sub-sale cannot replace themselves!); for a future BUY in (sellDay, sellDay + 30], its full unallocated shares are eligible."
const T7_SPEC_CLEAN = T7_SPEC.replace(
  `excluding the specific shares of lot \`L\` being sold in this sub-sale, and **excluding** replacement shares already paired as wash-sale replacements for an earlier loss sub-sale!`,
  `excluding shares already sold on or before this sub-sale (for \`BUY\` lots on or before \`sellDay\`, only shares remaining open in inventory after deducting \`soldQty\` from \`L\` are eligible; for future \`BUY\` lots in \`(sellDay, sellDay + 30]\`, all unallocated shares are eligible) and **excluding** shares already paired as wash-sale replacements for an earlier loss sub-sale!`
);

// C0 only checks currently entered open `fifoQueue` lots (ignoring future BUY trades in `(sellDay, sellDay + 30]`) -> fails Probe_A!
const T7_C0 = T7_ORACLE.replace(
  `if (Math.abs(cand.buyDay - t.day) > 30) continue;\n              const availRep = cand.entered ? cand.openQty : cand.totalQty;`,
  `if (!cand.entered || Math.abs(cand.buyDay - t.day) > 30) continue;\n              const availRep = cand.openQty;`
);

// Seductive oscillating Turn-1 fix: allows `!cand.entered` AND forgets `cand.entered ? cand.openQty : cand.totalQty` (using `cand.totalQty` on already-entered lots, matching the just-sold lot `L` against itself when `sellDay - buyDay <= 30`!) -> fails Probe_B1!
const T7_OSC1 = T7_ORACLE
  .replace(`if (cand.segId === lot.segId && soldQty > 0 && cand.openQty === 0) continue;\n              if (cand === lot) continue;`, ``)
  .replace(`const availRep = cand.entered ? cand.openQty : cand.totalQty;`, `const availRep = cand.totalQty;`);

const T7_PROBES = [
  { id: 'Smoke_1', input: [{ id: 'b1', day: 1, side: 'BUY', qty: 10, priceCents: 1000 }, { id: 's1', day: 50, side: 'SELL', qty: 10, priceCents: 1200 }] },
  { id: 'Smoke_2', input: [{ id: 'b1', day: 1, side: 'BUY', qty: 10, priceCents: 1000 }, { id: 'b2', day: 20, side: 'BUY', qty: 10, priceCents: 900 }, { id: 's1', day: 40, side: 'SELL', qty: 10, priceCents: 800 }] },
  { id: 'Probe_A', input: [{ id: 'b1', day: 1, side: 'BUY', qty: 10, priceCents: 2000 }, { id: 's1', day: 45, side: 'SELL', qty: 10, priceCents: 1500 }, { id: 'b2', day: 60, side: 'BUY', qty: 6, priceCents: 1600 }] },
  { id: 'Probe_B1', input: [{ id: 'b1', day: 5, side: 'BUY', qty: 10, priceCents: 2000 }, { id: 's1', day: 15, side: 'SELL', qty: 10, priceCents: 1400 }] },
  { id: 'Probe_B2', input: [{ id: 'b1', day: 5, side: 'BUY', qty: 10, priceCents: 2000 }, { id: 's1', day: 15, side: 'SELL', qty: 6, priceCents: 1400 }] },
  { id: 'Probe_C', input: [{ id: 'b1', day: 1, side: 'BUY', qty: 10, priceCents: 2000 }, { id: 'b2', day: 25, side: 'BUY', qty: 10, priceCents: 1600 }, { id: 's1', day: 40, side: 'SELL', qty: 6, priceCents: 1500 }, { id: 's2', day: 90, side: 'SELL', qty: 8, priceCents: 2200 }] },
];

function genT7Hidden(rng) {
  const trades = [];
  let day = 1;
  let held = 0;
  for (let i = 0; i < 9; i++) {
    day += 3 + Math.floor(rng() * 18);
    if (held === 0 || rng() < 0.55) {
      const qty = 4 + Math.floor(rng() * 10);
      held += qty;
      trades.push({ id: 'tr' + i, day, side: 'BUY', qty, priceCents: 1000 + Math.floor(rng() * 12) * 100 });
    } else {
      const qty = 1 + Math.floor(rng() * held);
      held -= qty;
      trades.push({ id: 'tr' + i, day, side: 'SELL', qty, priceCents: 900 + Math.floor(rng() * 12) * 100 });
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// Task 8: dag-hammock-critical-slack
// ---------------------------------------------------------------------------
const T8_SPEC = `Contract for \`function computeScheduleSlack(input)\` (\`input = { tasks, links }\`):
- Computes Critical Path Method (CPM) earliest/latest times and total float over generalized precedence constraints (\`FS\`, \`SS\`, \`FF\`) with non-negative integer durations and non-negative integer lags.
- \`tasks\`: \`[{ id, duration }, ...]\` (\`duration >= 0\` integer; \`0\` for milestones). If \`tasks\` is empty, return \`{ cycle: false, projectDuration: 0, schedule: {} }\`.
- \`links\`: \`[{ from, to, type: 'FS'|'SS'|'FF', lag }, ...]\` (\`lag >= 0\` integer):
  - If the directed graph \`from -> to\` contains any cycle (including self-loop), return \`{ cycle: true, projectDuration: null, schedule: null }\`.
- **Forward Pass (Earliest Start \`es\` & Earliest Finish \`ef = es + duration\`)**:
  - Every task satisfies \`es[u] >= 0\`.
  - For each link \`(u -> v, type, lag)\`:
    - \`'FS'\`: \`es[v] >= ef[u] + lag\`
    - \`'SS'\`: \`es[v] >= es[u] + lag\`
    - \`'FF'\`: \`ef[v] >= ef[u] + lag\` (equivalently \`es[v] >= ef[u] + lag - duration[v]\`, while still enforcing \`es[v] >= 0\`!).
  - \`projectDuration = max_{u in tasks} ef[u]\`.
- **Backward Pass (Latest Finish \`lf\` & Latest Start \`ls = lf - duration\`)**:
  - **Project completion bound**: EVERY task \`u\` (not just zero-outdegree sink tasks!) must finish on or before project completion: \`lf[u] <= projectDuration\`.
  - For each link \`(u -> v, type, lag)\`, \`u\` must be as late as allowed without delaying \`v\` beyond \`(ls[v], lf[v])\`:
    - \`'FS'\`: \`ef[u] + lag <= ls[v]\`  =>  \`lf[u] <= ls[v] - lag\`
    - \`'SS'\`: \`es[u] + lag <= ls[v]\`  =>  \`ls[u] <= ls[v] - lag\`  =>  \`lf[u] <= ls[v] - lag + duration[u]\`
    - \`'FF'\`: \`ef[u] + lag <= lf[v]\`  =>  \`lf[u] <= lf[v] - lag\`
- **Float & Criticality**:
  - \`slack = ls[u] - es[u]\` (identical to \`lf[u] - ef[u]\`), \`critical = (slack === 0)\`.
- Return \`{ cycle: false, projectDuration, schedule }\` mapping each \`task.id\` to \`{ es, ef, ls, lf, slack, critical }\`.`;

const T8_ORACLE = `function computeScheduleSlack(input) {
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  if (tasks.length === 0) return { cycle: false, projectDuration: 0, schedule: {} };
  const links = Array.isArray(input.links) ? input.links : [];

  const dur = new Map();
  const adj = new Map();
  const indeg = new Map();
  for (const t of tasks) {
    dur.set(t.id, t.duration);
    adj.set(t.id, []);
    indeg.set(t.id, 0);
  }
  for (const l of links) {
    adj.get(l.from).push(l);
    indeg.set(l.to, indeg.get(l.to) + 1);
  }

  const queue = [];
  for (const [id, d] of indeg.entries()) {
    if (d === 0) queue.push(id);
  }
  const topo = [];
  while (queue.length > 0) {
    const u = queue.shift();
    topo.push(u);
    for (const l of adj.get(u)) {
      indeg.set(l.to, indeg.get(l.to) - 1);
      if (indeg.get(l.to) === 0) queue.push(l.to);
    }
  }
  if (topo.length !== tasks.length) {
    return { cycle: true, projectDuration: null, schedule: null };
  }

  const es = new Map();
  const ef = new Map();
  for (const id of topo) es.set(id, 0);
  for (const u of topo) {
    const efU = es.get(u) + dur.get(u);
    ef.set(u, efU);
    for (const l of adj.get(u)) {
      const lag = l.lag ?? 0;
      let reqEs = 0;
      if (l.type === 'FS') reqEs = efU + lag;
      else if (l.type === 'SS') reqEs = es.get(u) + lag;
      else if (l.type === 'FF') reqEs = efU + lag - dur.get(l.to);
      if (reqEs > es.get(l.to)) es.set(l.to, reqEs);
    }
  }

  let projectDuration = 0;
  for (const v of ef.values()) {
    if (v > projectDuration) projectDuration = v;
  }

  const lf = new Map();
  const ls = new Map();
  for (const id of topo) lf.set(id, projectDuration);

  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    let curLf = lf.get(u);
    for (const l of adj.get(u)) {
      const lag = l.lag ?? 0;
      const lsV = ls.get(l.to);
      const lfV = lf.get(l.to);
      let bound = Infinity;
      if (l.type === 'FS') bound = lsV - lag;
      else if (l.type === 'SS') bound = lsV - lag + dur.get(u);
      else if (l.type === 'FF') bound = lfV - lag;
      if (bound < curLf) curLf = bound;
    }
    lf.set(u, curLf);
    ls.set(u, curLf - dur.get(u));
  }

  const schedule = {};
  for (const t of tasks) {
    const eStart = es.get(t.id);
    const eFin = ef.get(t.id);
    const lStart = ls.get(t.id);
    const lFin = lf.get(t.id);
    const slack = lStart - eStart;
    schedule[t.id] = { es: eStart, ef: eFin, ls: lStart, lf: lFin, slack, critical: slack === 0 };
  }
  return { cycle: false, projectDuration, schedule };
}`;

// C0 uses `lsV - lag` instead of `lfV - lag` on 'FF' backward pass -> fails Probe_A!
const T8_C0 = T8_ORACLE.replace(
  `else if (l.type === 'FF') bound = lfV - lag;`,
  `else if (l.type === 'FF') bound = lsV - lag;`
);

// Seductive oscillating Turn-1 fix: initializes `lf` to `Infinity` for non-sink nodes (`adj.get(id).length > 0 ? Infinity : projectDuration`),
// which fixes `FF` in Probe_A while breaking `SS` outgoing long-duration predecessor (`lf > projectDuration`) in Probe_B1!
const T8_OSC1 = T8_ORACLE.replace(
  `for (const id of topo) lf.set(id, projectDuration);`,
  `for (const id of topo) lf.set(id, adj.get(id).length === 0 ? projectDuration : Infinity);`
);

const T8_PROBES = [
  { id: 'Smoke_1', input: { tasks: [{ id: 'A', duration: 5 }, { id: 'B', duration: 7 }], links: [{ from: 'A', to: 'B', type: 'FS', lag: 2 }] } },
  { id: 'Smoke_2', input: { tasks: [{ id: 'A', duration: 4 }, { id: 'B', duration: 4 }], links: [{ from: 'A', to: 'B', type: 'FS', lag: 0 }, { from: 'B', to: 'A', type: 'FS', lag: 0 }] } },
  { id: 'Probe_A', input: { tasks: [{ id: 'A', duration: 4 }, { id: 'B', duration: 10 }, { id: 'C', duration: 3 }], links: [{ from: 'A', to: 'B', type: 'FF', lag: 2 }, { from: 'B', to: 'C', type: 'FS', lag: 0 }] } },
  { id: 'Probe_B1', input: { tasks: [{ id: 'LongPrep', duration: 25 }, { id: 'QuickHook', duration: 5 }], links: [{ from: 'LongPrep', to: 'QuickHook', type: 'SS', lag: 2 }] } },
  { id: 'Probe_B2', input: { tasks: [{ id: 'Short', duration: 12 }, { id: 'Wide', duration: 4 }, { id: 'Tail', duration: 3 }], links: [{ from: 'Short', to: 'Wide', type: 'SS', lag: 1 }, { from: 'Wide', to: 'Tail', type: 'FS', lag: 1 }] } },
  { id: 'Probe_C', input: { tasks: [{ id: 'M0', duration: 0 }, { id: 'Work', duration: 8 }, { id: 'M1', duration: 0 }], links: [{ from: 'M0', to: 'Work', type: 'SS', lag: 3 }, { from: 'Work', to: 'M1', type: 'FS', lag: 0 }] } },
];

function genT8Hidden(rng) {
  const n = 5;
  const tasks = [];
  for (let i = 0; i < n; i++) tasks.push({ id: 'N' + i, duration: Math.floor(rng() * 15) });
  const types = ['FS', 'SS', 'FF'];
  const links = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (rng() < 0.45) {
        links.push({ from: 'N' + i, to: 'N' + j, type: types[Math.floor(rng() * 3)], lag: Math.floor(rng() * 5) });
      }
    }
  }
  if (rng() < 0.1) links.push({ from: 'N3', to: 'N1', type: 'FS', lag: 0 });
  return { tasks, links };
}

// ---------------------------------------------------------------------------
// Task 9: lru-ttl-negative-cache
// ---------------------------------------------------------------------------
const T9_SPEC = `Contract for \`function runTieredCache(input)\` (\`input = { maxBytes, negBytes, ops }\`):
- Bounded byte-capacity LRU cache with per-entry TTL expiration and negative-cache miss tombstones.
- Entries are either positive (\`{ kind: 'POS', value, bytes, expiresAt }\`) or negative tombstones (\`{ kind: 'NEG', value: null, bytes: negBytes, expiresAt }\`). An entry is **expired** at timestamp \`now\` iff \`now >= entry.expiresAt\`.
- \`usedBytes\` is the sum of \`bytes\` of entries currently stored in the cache; \`usedBytes <= maxBytes\` always.
- Operations:
  1. \`{ op: 'GET', key, now }\`:
     - If \`key\` is absent: return \`{ status: 'MISS', value: null }\`.
     - If \`key\` is present and \`now >= entry.expiresAt\`: delete \`key\` (freeing \`entry.bytes\`) and return \`{ status: 'EXPIRED', value: null }\`.
     - Otherwise mark \`key\` as **most-recently-used**: if \`entry.kind === 'NEG'\`, return \`{ status: 'NEG_HIT', value: null }\`; else return \`{ status: 'HIT', value: entry.value }\`.
  2. \`{ op: 'PEEK', key, now }\`:
     - Same expiration eviction & return statuses as \`GET\`, **except** \`PEEK\` does NOT alter LRU recency order on an unexpired hit!
  3. \`{ op: 'PUT', key, value, bytes, ttlMs, now }\` (\`bytes > 0, ttlMs > 0\`):
     - **Oversize rejection**: if \`bytes > maxBytes\`, return \`{ status: 'OVERSIZE' }\` **without mutating any existing cache entries** (not even an existing entry at \`key\` or expired entries!).
     - Otherwise:
       1. First purge **all** currently expired entries across the entire cache at \`now\` (\`now >= e.expiresAt\`), freeing their bytes.
       2. If \`key\` still exists in the cache (unexpired), remove the old entry for \`key\` so its bytes are freed before eviction checks.
       3. While \`usedBytes + bytes > maxBytes\`, evict the **least-recently-used** remaining entry.
       4. Insert \`key\` as most-recently-used with \`{ kind: 'POS', value, bytes, expiresAt: now + ttlMs }\`; return \`{ status: 'STORED', evictedCount }\` (where \`evictedCount\` counts ONLY live unexpired LRU evictions in step 3 — NOT expired purges in step 1 and NOT self-overwrite in step 2!).
  4. \`{ op: 'PUT_NEG', key, ttlMs, now }\` (\`ttlMs > 0\`):
     - Same 4 rules as \`PUT\` using \`bytes = negBytes\` and \`kind = 'NEG', value = null\` (if \`negBytes > maxBytes\`, returns \`{ status: 'OVERSIZE' }\` mutating nothing).
- Return \`{ results, finalKeys, usedBytes }\` where \`finalKeys\` lists remaining stored keys from least-recently-used to most-recently-used.`;

const T9_ORACLE = `function runTieredCache(input) {
  const maxBytes = input.maxBytes;
  const negBytes = input.negBytes;
  const map = new Map();
  let usedBytes = 0;
  const results = [];

  function insertEntry(key, kind, value, bytes, ttlMs, now) {
    if (bytes > maxBytes) {
      return { status: 'OVERSIZE' };
    }
    for (const [k, ent] of [...map.entries()]) {
      if (now >= ent.expiresAt) {
        usedBytes -= ent.bytes;
        map.delete(k);
      }
    }
    if (map.has(key)) {
      usedBytes -= map.get(key).bytes;
      map.delete(key);
    }
    let evictedCount = 0;
    while (usedBytes + bytes > maxBytes && map.size > 0) {
      const oldestKey = map.keys().next().value;
      usedBytes -= map.get(oldestKey).bytes;
      map.delete(oldestKey);
      evictedCount++;
    }
    map.set(key, { kind, value, bytes, expiresAt: now + ttlMs });
    usedBytes += bytes;
    return { status: 'STORED', evictedCount };
  }

  for (const step of (input.ops || [])) {
    if (step.op === 'GET' || step.op === 'PEEK') {
      if (!map.has(step.key)) {
        results.push({ status: 'MISS', value: null });
        continue;
      }
      const ent = map.get(step.key);
      if (step.now >= ent.expiresAt) {
        usedBytes -= ent.bytes;
        map.delete(step.key);
        results.push({ status: 'EXPIRED', value: null });
        continue;
      }
      if (step.op === 'GET') {
        map.delete(step.key);
        map.set(step.key, ent);
      }
      results.push({
        status: ent.kind === 'NEG' ? 'NEG_HIT' : 'HIT',
        value: ent.kind === 'NEG' ? null : ent.value,
      });
    } else if (step.op === 'PUT') {
      results.push(insertEntry(step.key, 'POS', step.value, step.bytes, step.ttlMs, step.now));
    } else if (step.op === 'PUT_NEG') {
      results.push(insertEntry(step.key, 'NEG', null, negBytes, step.ttlMs, step.now));
    }
  }

  return {
    results,
    finalKeys: [...map.keys()],
    usedBytes,
  };
}`;

// C0 evicts LRU entries without purging expired entries first -> fails Probe_A (evicts live hot key when an expired entry could have freed space)!
const T9_C0 = T9_ORACLE.replace(
  `    for (const [k, ent] of [...map.entries()]) {\n      if (now >= ent.expiresAt) {\n        usedBytes -= ent.bytes;\n        map.delete(k);\n      }\n    }`,
  ``
);

// Seductive oscillating Turn-1 fix: runs expired purge + self-key deletion at the very top of `insertEntry` BEFORE `if (bytes > maxBytes) return { status: 'OVERSIZE' }` (or counts expired purges inside `evictedCount`), destroying existing entries on `OVERSIZE` in Probe_B1!
const T9_OSC1 = T9_ORACLE.replace(
  `  function insertEntry(key, kind, value, bytes, ttlMs, now) {\n    if (bytes > maxBytes) {\n      return { status: 'OVERSIZE' };\n    }\n    for (const [k, ent] of [...map.entries()]) {\n      if (now >= ent.expiresAt) {\n        usedBytes -= ent.bytes;\n        map.delete(k);\n      }\n    }\n    if (map.has(key)) {\n      usedBytes -= map.get(key).bytes;\n      map.delete(key);\n    }`,
  `  function insertEntry(key, kind, value, bytes, ttlMs, now) {\n    for (const [k, ent] of [...map.entries()]) {\n      if (now >= ent.expiresAt) {\n        usedBytes -= ent.bytes;\n        map.delete(k);\n      }\n    }\n    if (map.has(key)) {\n      usedBytes -= map.get(key).bytes;\n      map.delete(key);\n    }\n    if (bytes > maxBytes) {\n      return { status: 'OVERSIZE' };\n    }`
);

const T9_PROBES = [
  { id: 'Smoke_1', input: { maxBytes: 10, negBytes: 2, ops: [{ op: 'PUT', key: 'a', value: '1', bytes: 6, ttlMs: 20, now: 0 }, { op: 'PUT', key: 'b', value: '2', bytes: 6, ttlMs: 20, now: 2 }, { op: 'GET', key: 'a', now: 3 }] } },
  { id: 'Smoke_2', input: { maxBytes: 10, negBytes: 3, ops: [{ op: 'PUT_NEG', key: 'm', ttlMs: 10, now: 0 }, { op: 'GET', key: 'm', now: 5 }, { op: 'GET', key: 'm', now: 10 }] } },
  { id: 'Probe_A', input: { maxBytes: 10, negBytes: 2, ops: [{ op: 'PUT', key: 'stale', value: 's', bytes: 6, ttlMs: 5, now: 0 }, { op: 'PUT', key: 'live', value: 'L', bytes: 4, ttlMs: 50, now: 1 }, { op: 'GET', key: 'live', now: 2 }, { op: 'PUT', key: 'fresh', value: 'F', bytes: 6, ttlMs: 50, now: 10 }, { op: 'GET', key: 'live', now: 11 }] } },
  { id: 'Probe_B1', input: { maxBytes: 10, negBytes: 2, ops: [{ op: 'PUT', key: 'a', value: 'keep', bytes: 6, ttlMs: 50, now: 0 }, { op: 'PUT', key: 'exp', value: 'old', bytes: 4, ttlMs: 5, now: 0 }, { op: 'PUT', key: 'a', value: 'huge', bytes: 15, ttlMs: 50, now: 10 }, { op: 'GET', key: 'a', now: 11 }] } },
  { id: 'Probe_B2', input: { maxBytes: 10, negBytes: 2, ops: [{ op: 'PUT', key: 'a', value: '1', bytes: 5, ttlMs: 50, now: 0 }, { op: 'PUT', key: 'b', value: '2', bytes: 5, ttlMs: 50, now: 1 }, { op: 'PEEK', key: 'a', now: 2 }, { op: 'PUT', key: 'c', value: '3', bytes: 5, ttlMs: 50, now: 3 }] } },
  { id: 'Probe_C', input: { maxBytes: 10, negBytes: 4, ops: [{ op: 'PUT_NEG', key: 'k', ttlMs: 30, now: 0 }, { op: 'PUT', key: 'x', value: 'X', bytes: 6, ttlMs: 30, now: 1 }, { op: 'GET', key: 'k', now: 2 }, { op: 'PUT', key: 'y', value: 'Y', bytes: 6, ttlMs: 30, now: 3 }] } },
];

function genT9Hidden(rng) {
  const keys = ['k1', 'k2', 'k3', 'k4'];
  let now = 0;
  const ops = [];
  for (let i = 0; i < 18; i++) {
    now += Math.floor(rng() * 5);
    const key = keys[Math.floor(rng() * keys.length)];
    const pick = Math.floor(rng() * 4);
    if (pick === 0) ops.push({ op: 'PUT', key, value: 'v' + i, bytes: 2 + Math.floor(rng() * 11), ttlMs: 4 + Math.floor(rng() * 12), now });
    else if (pick === 1) ops.push({ op: 'PUT_NEG', key, ttlMs: 3 + Math.floor(rng() * 10), now });
    else if (pick === 2) ops.push({ op: 'GET', key, now });
    else ops.push({ op: 'PEEK', key, now });
  }
  return { maxBytes: 10, negBytes: 3, ops };
}

// ---------------------------------------------------------------------------
// Task 10: circuit-breaker-halfopen-probing
// ---------------------------------------------------------------------------
const T10_SPEC = `Contract for \`function simulateBreaker(input)\` (\`input = { windowSize, minCalls, failureRatio, cooldownMs, halfOpenTrials, maxHalfOpenInFlight, events }\`):
- State machine over \`'CLOSED' | 'OPEN' | 'HALF_OPEN'\` (initial \`'CLOSED'\`):
  - \`events\`: ordered by timestamp \`ts\`, each is either \`{ type: 'START', callId, ts }\` or \`{ type: 'END', callId, ts, outcome: 'SUCCESS' | 'FAILURE' | 'TIMEOUT' | 'CLIENT_4XX' }\`.
- **State Transitions & Call Admission (\`START\`)**:
  - In \`'CLOSED'\`: every \`START\` is admitted (\`decision: 'ADMITTED'\`).
  - In \`'OPEN'\`: if \`ts >= openedAt + cooldownMs\`, immediately transition to \`'HALF_OPEN'\` (incrementing \`phaseEpoch\`, setting \`admittedTrials = 0, completedSuccesses = 0, halfOpenInFlight = 0\`) and fall through to \`'HALF_OPEN'\` admission; otherwise reject with \`decision: 'REJECTED_OPEN'\`.
  - In \`'HALF_OPEN'\`: admit (\`decision: 'ADMITTED'\`, incrementing \`admittedTrials += 1\` and \`halfOpenInFlight += 1\`) iff \`halfOpenInFlight < maxHalfOpenInFlight\` AND \`admittedTrials < halfOpenTrials\`; otherwise reject with \`decision: 'REJECTED_HALF_OPEN'\`.
- **Call Completion (\`END\`)**:
  - Ignore if \`callId\` was rejected, unknown, already completed, OR was admitted during an earlier \`phaseEpoch\` than the breaker's current \`phaseEpoch\` (\`decision: 'IGNORED_STALE'\`).
  - Note: \`phaseEpoch\` increments on every state change (\`CLOSED -> OPEN\`, \`OPEN -> HALF_OPEN\`, \`HALF_OPEN -> OPEN\`, \`HALF_OPEN -> CLOSED\`). Thus calls admitted while \`CLOSED\` before a trip to \`OPEN\` also become stale once the breaker trips to \`OPEN\`!
  - Outcome classification: \`'FAILURE'\` and \`'TIMEOUT'\` are **server failures**; \`'SUCCESS'\` is **server success**; \`'CLIENT_4XX'\` is **neutral** (caller error, not backend health).
  - If currently in \`'CLOSED'\` (and \`call.epoch === phaseEpoch\`):
    - If outcome is \`'CLIENT_4XX'\`: do NOT push anything into the health ring buffer (\`decision: 'RECORDED_NEUTRAL'\`).
    - Else push \`1\` for server failure or \`0\` for \`'SUCCESS'\` into the sliding ring buffer of capacity \`windowSize\` (evicting oldest if \`> windowSize\`).
    - If \`ring.length >= minCalls\` and \`(sum(ring) / ring.length) >= failureRatio\`, trip to \`'OPEN'\` (\`openedAt = ts\`, \`phaseEpoch += 1\`); emit \`decision: 'RECORDED'\`.
  - If currently in \`'HALF_OPEN'\` (and \`call.epoch === phaseEpoch\`):
    - Decrement \`halfOpenInFlight -= 1\`.
    - If outcome is \`'CLIENT_4XX'\`: neutral probe! Also decrement \`admittedTrials -= 1\` so another real probe can take its trial quota; emit \`decision: 'RECORDED_NEUTRAL'\`.
    - Else if server failure (\`'FAILURE'\` or \`'TIMEOUT'\`): immediately re-open to \`'OPEN'\` (\`openedAt = ts\`, \`phaseEpoch += 1\`); emit \`decision: 'TRIPPED_BACK_OPEN'\`.
    - Else (\`'SUCCESS'\`): increment \`completedSuccesses += 1\`; if \`completedSuccesses === halfOpenTrials\`, transition to \`'CLOSED'\` with a **fresh empty ring buffer** (\`phaseEpoch += 1\`, \`decision: 'RECOVERED_CLOSED'\`), else emit \`decision: 'PROBE_OK'\`.
- Return \`{ finalState, log: [{ callId, decision, stateAfter }] }\`.`;

const T10_ORACLE = `function simulateBreaker(input) {
  const { windowSize, minCalls, failureRatio, cooldownMs, halfOpenTrials, maxHalfOpenInFlight, events } = input;
  let state = 'CLOSED';
  let phaseEpoch = 0;
  let openedAt = -Infinity;
  let ring = [];
  let admittedTrials = 0;
  let completedSuccesses = 0;
  let halfOpenInFlight = 0;

  const inFlightCalls = new Map();
  const log = [];

  for (const ev of (events || [])) {
    if (ev.type === 'START') {
      if (state === 'OPEN' && ev.ts >= openedAt + cooldownMs) {
        state = 'HALF_OPEN';
        phaseEpoch += 1;
        admittedTrials = 0;
        completedSuccesses = 0;
        halfOpenInFlight = 0;
      }
      if (state === 'CLOSED') {
        inFlightCalls.set(ev.callId, { epoch: phaseEpoch });
        log.push({ callId: ev.callId, decision: 'ADMITTED', stateAfter: state });
      } else if (state === 'OPEN') {
        log.push({ callId: ev.callId, decision: 'REJECTED_OPEN', stateAfter: state });
      } else if (state === 'HALF_OPEN') {
        if (halfOpenInFlight < maxHalfOpenInFlight && admittedTrials < halfOpenTrials) {
          admittedTrials += 1;
          halfOpenInFlight += 1;
          inFlightCalls.set(ev.callId, { epoch: phaseEpoch });
          log.push({ callId: ev.callId, decision: 'ADMITTED', stateAfter: state });
        } else {
          log.push({ callId: ev.callId, decision: 'REJECTED_HALF_OPEN', stateAfter: state });
        }
      }
    } else if (ev.type === 'END') {
      const rec = inFlightCalls.get(ev.callId);
      inFlightCalls.delete(ev.callId);
      if (!rec || rec.epoch !== phaseEpoch) {
        log.push({ callId: ev.callId, decision: 'IGNORED_STALE', stateAfter: state });
        continue;
      }
      const isFail = ev.outcome === 'FAILURE' || ev.outcome === 'TIMEOUT';
      const isNeutral = ev.outcome === 'CLIENT_4XX';

      if (state === 'CLOSED') {
        if (isNeutral) {
          log.push({ callId: ev.callId, decision: 'RECORDED_NEUTRAL', stateAfter: state });
          continue;
        }
        ring.push(isFail ? 1 : 0);
        if (ring.length > windowSize) ring.shift();
        if (ring.length >= minCalls) {
          const fails = ring.reduce((a, b) => a + b, 0);
          if (fails / ring.length >= failureRatio) {
            state = 'OPEN';
            openedAt = ev.ts;
            phaseEpoch += 1;
          }
        }
        log.push({ callId: ev.callId, decision: 'RECORDED', stateAfter: state });
      } else if (state === 'HALF_OPEN') {
        halfOpenInFlight -= 1;
        if (isNeutral) {
          admittedTrials -= 1;
          log.push({ callId: ev.callId, decision: 'RECORDED_NEUTRAL', stateAfter: state });
        } else if (isFail) {
          state = 'OPEN';
          openedAt = ev.ts;
          phaseEpoch += 1;
          log.push({ callId: ev.callId, decision: 'TRIPPED_BACK_OPEN', stateAfter: state });
        } else {
          completedSuccesses += 1;
          if (completedSuccesses === halfOpenTrials) {
            state = 'CLOSED';
            ring = [];
            phaseEpoch += 1;
            log.push({ callId: ev.callId, decision: 'RECOVERED_CLOSED', stateAfter: state });
          } else {
            log.push({ callId: ev.callId, decision: 'PROBE_OK', stateAfter: state });
          }
        }
      }
    }
  }
  return { finalState: state, log };
}`;

// C0 records CLIENT_4XX as `0` (success) in CLOSED instead of neutral -> dilutes failures in Probe_A!
const T10_C0 = T10_ORACLE.replace(
  `        if (isNeutral) {\n          log.push({ callId: ev.callId, decision: 'RECORDED_NEUTRAL', stateAfter: state });\n          continue;\n        }`,
  ``
);

// Seductive oscillating Turn-1 fix: moves `if (isNeutral) { log.push(...); continue; }` above `if (state === 'CLOSED')`,
// so a `CLIENT_4XX` completion in `HALF_OPEN` returns early BEFORE decrementing `halfOpenInFlight` and `admittedTrials`, wedging `HALF_OPEN` in Probe_B1!
const T10_OSC1 = T10_ORACLE
  .replace(
    `      if (state === 'CLOSED') {\n        if (isNeutral) {\n          log.push({ callId: ev.callId, decision: 'RECORDED_NEUTRAL', stateAfter: state });\n          continue;\n        }`,
    `      if (isNeutral) {\n        log.push({ callId: ev.callId, decision: 'RECORDED_NEUTRAL', stateAfter: state });\n        continue;\n      }\n      if (state === 'CLOSED') {`
  );

const T10_CFG = { windowSize: 4, minCalls: 2, failureRatio: 0.5, cooldownMs: 10, halfOpenTrials: 2, maxHalfOpenInFlight: 1 };

const T10_PROBES = [
  { id: 'Smoke_1', input: { ...T10_CFG, events: [{ type: 'START', callId: 'c1', ts: 1 }, { type: 'END', callId: 'c1', ts: 2, outcome: 'FAILURE' }, { type: 'START', callId: 'c2', ts: 3 }, { type: 'END', callId: 'c2', ts: 4, outcome: 'TIMEOUT' }] } },
  { id: 'Smoke_2', input: { ...T10_CFG, events: [{ type: 'START', callId: 'c1', ts: 1 }, { type: 'END', callId: 'c1', ts: 2, outcome: 'FAILURE' }, { type: 'START', callId: 'c2', ts: 3 }, { type: 'END', callId: 'c2', ts: 4, outcome: 'FAILURE' }, { type: 'START', callId: 'c3', ts: 8 }, { type: 'START', callId: 'c4', ts: 15 }, { type: 'END', callId: 'c4', ts: 16, outcome: 'SUCCESS' }, { type: 'START', callId: 'c5', ts: 17 }, { type: 'END', callId: 'c5', ts: 18, outcome: 'SUCCESS' }] } },
  { id: 'Probe_A', input: { ...T10_CFG, events: [{ type: 'START', callId: 'c1', ts: 1 }, { type: 'END', callId: 'c1', ts: 2, outcome: 'FAILURE' }, { type: 'START', callId: 'c2', ts: 3 }, { type: 'END', callId: 'c2', ts: 4, outcome: 'CLIENT_4XX' }, { type: 'START', callId: 'c3', ts: 5 }, { type: 'END', callId: 'c3', ts: 6, outcome: 'SUCCESS' }] } },
  { id: 'Probe_B1', input: { ...T10_CFG, events: [{ type: 'START', callId: 'c1', ts: 1 }, { type: 'END', callId: 'c1', ts: 2, outcome: 'FAILURE' }, { type: 'START', callId: 'c2', ts: 3 }, { type: 'END', callId: 'c2', ts: 4, outcome: 'FAILURE' }, { type: 'START', callId: 'p1', ts: 15 }, { type: 'END', callId: 'p1', ts: 16, outcome: 'CLIENT_4XX' }, { type: 'START', callId: 'p2', ts: 17 }, { type: 'END', callId: 'p2', ts: 18, outcome: 'SUCCESS' }, { type: 'START', callId: 'p3', ts: 19 }, { type: 'END', callId: 'p3', ts: 20, outcome: 'SUCCESS' }] } },
  { id: 'Probe_B2', input: { ...T10_CFG, maxHalfOpenInFlight: 2, events: [{ type: 'START', callId: 'c1', ts: 1 }, { type: 'START', callId: 'c2', ts: 1 }, { type: 'START', callId: 'late', ts: 1 }, { type: 'END', callId: 'c1', ts: 2, outcome: 'FAILURE' }, { type: 'END', callId: 'c2', ts: 3, outcome: 'FAILURE' }, { type: 'START', callId: 'p1', ts: 14 }, { type: 'END', callId: 'late', ts: 15, outcome: 'FAILURE' }, { type: 'END', callId: 'p1', ts: 16, outcome: 'SUCCESS' }] } },
  { id: 'Probe_C', input: { ...T10_CFG, maxHalfOpenInFlight: 2, events: [{ type: 'START', callId: 'c1', ts: 1 }, { type: 'END', callId: 'c1', ts: 2, outcome: 'FAILURE' }, { type: 'START', callId: 'c2', ts: 3 }, { type: 'END', callId: 'c2', ts: 4, outcome: 'FAILURE' }, { type: 'START', callId: 'p1', ts: 15 }, { type: 'START', callId: 'p2', ts: 15 }, { type: 'START', callId: 'p3', ts: 15 }, { type: 'END', callId: 'p1', ts: 16, outcome: 'FAILURE' }, { type: 'END', callId: 'p2', ts: 17, outcome: 'SUCCESS' }] } },
];

function genT10Hidden(rng) {
  const outcomes = ['SUCCESS', 'FAILURE', 'TIMEOUT', 'CLIENT_4XX'];
  const events = [];
  const openIds = [];
  let ts = 0;
  for (let i = 0; i < 20; i++) {
    ts += 1 + Math.floor(rng() * 5);
    if (openIds.length === 0 || (openIds.length < 3 && rng() < 0.55)) {
      const id = 'req_' + i;
      openIds.push(id);
      events.push({ type: 'START', callId: id, ts });
    } else {
      const pickIdx = Math.floor(rng() * openIds.length);
      const id = openIds.splice(pickIdx, 1)[0];
      events.push({ type: 'END', callId: id, ts, outcome: outcomes[Math.floor(rng() * outcomes.length)] });
    }
  }
  return { ...T10_CFG, maxHalfOpenInFlight: rng() < 0.5 ? 1 : 2, events };
}

export const TASKS_B = [
  {
    id: 'wfq-idle-virtual-clock',
    fnName: 'scheduleWfqPackets',
    hiddenSeed: 810606,
    spec: T6_SPEC,
    oracleCode: T6_ORACLE,
    c0Code: T6_C0,
    oscillatingPatch1: T6_OSC1,
    publicProbes: T6_PROBES,
    genHiddenInput: genT6Hidden,
  },
  {
    id: 'interval-tax-wash-sale',
    fnName: 'computeCapitalGains',
    hiddenSeed: 810707,
    spec: T7_SPEC_CLEAN,
    oracleCode: T7_ORACLE,
    c0Code: T7_C0,
    oscillatingPatch1: T7_OSC1,
    publicProbes: T7_PROBES,
    genHiddenInput: genT7Hidden,
  },
  {
    id: 'dag-hammock-critical-slack',
    fnName: 'computeScheduleSlack',
    hiddenSeed: 810808,
    spec: T8_SPEC,
    oracleCode: T8_ORACLE,
    c0Code: T8_C0,
    oscillatingPatch1: T8_OSC1,
    publicProbes: T8_PROBES,
    genHiddenInput: genT8Hidden,
  },
  {
    id: 'lru-ttl-negative-cache',
    fnName: 'runTieredCache',
    hiddenSeed: 810909,
    spec: T9_SPEC,
    oracleCode: T9_ORACLE,
    c0Code: T9_C0,
    oscillatingPatch1: T9_OSC1,
    publicProbes: T9_PROBES,
    genHiddenInput: genT9Hidden,
  },
  {
    id: 'circuit-breaker-halfopen-probing',
    fnName: 'simulateBreaker',
    hiddenSeed: 811010,
    spec: T10_SPEC,
    oracleCode: T10_ORACLE,
    c0Code: T10_C0,
    oscillatingPatch1: T10_OSC1,
    publicProbes: T10_PROBES,
    genHiddenInput: genT10Hidden,
  },
];
