// Tasks 1-5 for chaitin-left-edge-coloring: 5 interval-lane & pinned/blackout slot minimization tasks
// (strictly disjoint from scratch calibration tasks: drone charging pads, vet procedure suites, shader banks).
import { solveIntervalPackingReference } from './evaluator.mjs';

// Preserve the heuristic used to grade the recorded trial. The oracle shares its
// greedy choices, so agreement does not prove a minimum (see shard case 6 in README.md).
const PURE_INTERVAL_SOLVER_BODY = `
function __packGroup(items, blackouts) {
  if (items.length === 0) return { count: 0, assign: {} };
  const n = items.length;
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.max(items[i].s, items[j].s) < Math.min(items[i].e, items[j].e)) {
        adj[i].push(j); adj[j].push(i);
      }
    }
  }
  let minK = 1;
  for (const it of items) if (it.pin !== null && it.pin + 1 > minK) minK = it.pin + 1;
  const ev = [];
  for (const it of items) { ev.push([it.s, 1]); ev.push([it.e, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  for (const [, d] of ev) { cur += d; if (cur > minK) minK = cur; }

  for (let K = minK; K <= n + minK + 2; K++) {
    const allowed = items.map((it, idx) => {
      if (it.pin !== null) return [it.pin];
      const bad = new Set();
      for (const nb of adj[idx]) if (items[nb].pin !== null) bad.add(items[nb].pin);
      const ok = [];
      for (let c = 0; c < K; c++) {
        if (bad.has(c)) continue;
        let blk = false;
        for (const bl of blackouts) {
          if (bl.lane === c && Math.max(it.s, bl.s) < Math.min(it.e, bl.e)) { blk = true; break; }
        }
        if (!blk) ok.push(c);
      }
      return ok;
    });
    if (allowed.some((a) => a.length === 0)) continue;

    const active = new Set();
    for (let i = 0; i < n; i++) if (items[i].pin === null) active.add(i);
    const stack = [];
    while (active.size > 0) {
      let pick = -1;
      for (const i of active) {
        let deg = 0;
        for (const nb of adj[i]) if (active.has(nb)) deg++;
        if (deg < allowed[i].length) { pick = i; break; }
      }
      if (pick === -1) {
        for (const i of active) {
          if (pick === -1 || allowed[i].length < allowed[pick].length || (allowed[i].length === allowed[pick].length && items[i].s < items[pick].s)) pick = i;
        }
      }
      active.delete(pick);
      stack.push(pick);
    }
    const color = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) if (items[i].pin !== null) color[i] = items[i].pin;
    let okAll = true;
    for (let p = stack.length - 1; p >= 0; p--) {
      const i = stack[p];
      let chosen = -1;
      for (const c of allowed[i]) {
        let clash = false;
        for (const nb of adj[i]) if (color[nb] === c) { clash = true; break; }
        if (!clash) { chosen = c; break; }
      }
      if (chosen === -1) { okAll = false; break; }
      color[i] = chosen;
    }
    if (okAll) {
      const assign = {};
      let used = 0;
      for (let i = 0; i < n; i++) { assign[items[i].id] = color[i]; if (color[i] + 1 > used) used = color[i] + 1; }
      return { count: used, assign };
    }
  }
  throw new Error('No coloring');
}
`;

// Standard adversarial + random case builder for 1-group interval tasks
function makeSingleGroupCases(rng, mapItem, mapBlackout) {
  const raw = [
    // Case 0: Classic end-time-sort failure ([10,40), [50,70), [0,60), [60,100)) -> opt = 2, end-sort = 3!
    {
      items: [
        { id: 'x0', s: 10, e: 40, pin: null },
        { id: 'x1', s: 50, e: 70, pin: null },
        { id: 'x2', s: 0, e: 60, pin: null },
        { id: 'x3', s: 60, e: 100, pin: null },
      ],
      blackouts: [],
    },
    // Case 1: Pre-pinned gap + forced bridge ([0,30) unpinned, [20,70) unpinned, [40,60) pin=1, [80,100) pin=0) -> opt = 2!
    {
      items: [
        { id: 'u0', s: 0, e: 30, pin: null },
        { id: 'u1', s: 20, e: 70, pin: null },
        { id: 'p1', s: 40, e: 60, pin: 1 },
        { id: 'p0', s: 80, e: 100, pin: 0 },
      ],
      blackouts: [],
    },
    // Case 2: Blackout on lane 0 [40, 60) forcing bridge [20, 70) onto lane 1 while [0, 30) tucks into lane 0 -> opt = 2!
    {
      items: [
        { id: 'b0', s: 0, e: 30, pin: null },
        { id: 'b1', s: 20, e: 70, pin: null },
        { id: 'b2', s: 60, e: 95, pin: null },
      ],
      blackouts: [{ lane: 0, s: 40, e: 60 }],
    },
    // Case 3: Empty input
    { items: [], blackouts: [] },
  ];
  for (let c = 0; c < 24; c++) {
    const items = [];
    const pinLane = c % 2;
    const ps = 45 + Math.floor(rng() * 35);
    items.push({ id: `pin_${c}`, s: ps, e: ps + 20, pin: pinLane });
    for (let i = 0; i < 13; i++) {
      const s = 10 + Math.floor(rng() * 100);
      const dur = 8 + Math.floor(rng() * 28);
      items.push({ id: `it_${c}_${i}`, s, e: s + dur, pin: null });
    }
    const bl = [{ lane: (c + 1) % 2, s: 25, e: 40 }];
    raw.push({ items, blackouts: bl });
  }
  return raw.map(({ items, blackouts }) => ({
    input: { items: items.map(mapItem), blackouts: blackouts.map(mapBlackout) },
  }));
}

// ---------------------------------------------------------------------------
// Task 1: Hospital Operating-Theater Packer (`operating-theater-surgeon-packer`)
// ---------------------------------------------------------------------------
function buildTask1OperatingTheaters() {
  const spec = `Implement \`function packOperatingTheaters({ surgeries, roomClosures = [] })\` assigning hospital surgeries to the minimum number of operating theaters \`0 .. theaterCount - 1\`.

Inputs:
- \`surgeries\`: array of \`{ surgeryId: string, startMin: number, endMin: number, sterilizeMin: number, pinnedTheater: number | null }\` (integers with \`startMin < endMin\`, \`sterilizeMin >= 0\`; when \`pinnedTheater !== null\`, \`pinnedTheater >= 0\` is mandatory). Each surgery occupies its theater over \`[startMin, endMin + sterilizeMin)\`.
- \`roomClosures\`: array of \`{ theater: number, startMin: number, endMin: number }\` (\`theater >= 0\`, \`startMin < endMin\`) marking half-open maintenance windows \`[startMin, endMin)\` during which \`theater\` cannot overlap any surgery's \`[startMin, endMin + sterilizeMin)\`.

Touching half-open intervals (\`endA === startB\`) do NOT conflict. Return \`{ theaterCount, theaterBySurgery }\` (\`theaterCount = 0\` when \`surgeries\` is empty; otherwise minimum \`theaterCount >= 1 + max(assignedTheater)\` such that every \`surgeryId\` maps to an integer \`0 .. theaterCount - 1\` with zero overlaps).`;

  const oracleSource = `${PURE_INTERVAL_SOLVER_BODY}
function packOperatingTheaters({ surgeries, roomClosures = [] }) {
  const items = surgeries.map((x) => ({ id: x.surgeryId, s: x.startMin, e: x.endMin + x.sterilizeMin, pin: x.pinnedTheater }));
  const blackouts = roomClosures.map((b) => ({ lane: b.theater, s: b.startMin, e: b.endMin }));
  const res = __packGroup(items, blackouts);
  return { theaterCount: res.count, theaterBySurgery: res.assign };
}`;

  // End-time-sort decoy (classic Activity-Selection confusion!)
  const decoySource = `function packOperatingTheaters({ surgeries, roomClosures = [] }) {
  if (!surgeries.length) return { theaterCount: 0, theaterBySurgery: {} };
  const sorted = [...surgeries].sort((a, b) => (a.endMin + a.sterilizeMin) - (b.endMin + b.sterilizeMin));
  const lanes = [];
  const theaterBySurgery = {};
  for (const x of sorted) {
    const s = x.startMin, e = x.endMin + x.sterilizeMin;
    if (x.pinnedTheater !== null) {
      while (lanes.length <= x.pinnedTheater) lanes.push([]);
      lanes[x.pinnedTheater].push([s, e]);
      theaterBySurgery[x.surgeryId] = x.pinnedTheater;
      continue;
    }
    let pick = -1;
    for (let c = 0; ; c++) {
      while (lanes.length <= c) lanes.push([]);
      const blk = roomClosures.some((b) => b.theater === c && Math.max(s, b.startMin) < Math.min(e, b.endMin));
      if (!blk && lanes[c].every(([ls, le]) => Math.max(s, ls) >= Math.min(e, le))) { pick = c; break; }
    }
    lanes[pick].push([s, e]);
    theaterBySurgery[x.surgeryId] = pick;
  }
  const used = Math.max(...Object.values(theaterBySurgery)) + 1;
  return { theaterCount: used, theaterBySurgery };
}`;

  return {
    id: 'operating-theater-surgeon-packer',
    kind: 'interval',
    fnName: 'packOperatingTheaters',
    seedOffset: 101,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return makeSingleGroupCases(
        rng,
        (it) => ({ surgeryId: it.id, startMin: it.s, endMin: it.e - 4, sterilizeMin: 4, pinnedTheater: it.pin }),
        (bl) => ({ theater: bl.lane, startMin: bl.s, endMin: bl.e }),
      ).map(({ input }) => ({ input: { surgeries: input.items, roomClosures: input.blackouts } }));
    },
    verifyCase(inp, got) {
      if (!got || !Number.isInteger(got.theaterCount) || typeof got.theaterBySurgery !== 'object' || got.theaterBySurgery === null) {
        return { ok: false, kind: 'malformed_output', detail: 'bad return shape' };
      }
      const items = inp.surgeries.map((x) => ({ id: x.surgeryId, s: x.startMin, e: x.endMin + x.sterilizeMin, pin: x.pinnedTheater }));
      const blackouts = (inp.roomClosures || []).map((b) => ({ lane: b.theater, s: b.startMin, e: b.endMin }));
      const ref = solveIntervalPackingReference({ items, blackouts });
      if (items.length === 0) {
        return got.theaterCount === 0 ? { ok: true } : { ok: false, kind: 'suboptimal_slots_or_spills', detail: 'non-zero empty count' };
      }
      const byLane = new Map();
      for (const it of items) {
        const c = got.theaterBySurgery[it.id];
        if (!Number.isInteger(c) || c < 0 || c >= got.theaterCount) return { ok: false, kind: 'invalid_slot_index', detail: `bad theater ${c}` };
        if (it.pin !== null && c !== it.pin) return { ok: false, kind: 'pinned_constraint_violation', detail: `pin ${it.id}` };
        if (!byLane.has(c)) byLane.set(c, []);
        byLane.get(c).push([it.s, it.e]);
      }
      for (const bl of blackouts) {
        for (const [s, e] of byLane.get(bl.lane) || []) {
          if (Math.max(s, bl.s) < Math.min(e, bl.e)) return { ok: false, kind: 'conflict_collision', detail: 'closure overlap' };
        }
      }
      for (const spans of byLane.values()) {
        spans.sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < spans.length; i++) {
          if (spans[i][0] < spans[i - 1][1]) return { ok: false, kind: 'conflict_collision', detail: 'surgery overlap' };
        }
      }
      if (got.theaterCount > ref.laneCount) {
        return { ok: false, kind: 'suboptimal_slots_or_spills', detail: `got ${got.theaterCount} > opt ${ref.laneCount}` };
      }
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------------------
// Task 2: UI Gantt Swimlane Minimum-Track Layout (`gantt-swimlane-track-layout`)
// Multi-group (`sectionId`) with pixel label overhang + locked track segments
// ---------------------------------------------------------------------------
function buildTask2GanttSwimlanes() {
  const spec = `Implement \`function layoutGanttSwimlanes({ bars, reservedSpans = [] })\` packing timeline bars into the minimum number of horizontal tracks per \`sectionId\`.

Inputs:
- \`bars\`: array of \`{ barId: string, sectionId: string, xStartPx: number, xEndPx: number, labelOverhangPx: number, pinnedTrack: number | null }\` (integers with \`xStartPx < xEndPx\`, \`labelOverhangPx >= 0\`; when \`pinnedTrack !== null\`, \`pinnedTrack >= 0\` is mandatory within that bar's \`sectionId\`). Each bar occupies \`[xStartPx, xEndPx + labelOverhangPx)\` inside its \`sectionId\` (tracks are independent across distinct \`sectionId\`s).
- \`reservedSpans\`: array of \`{ sectionId: string, track: number, xStartPx: number, xEndPx: number }\` (\`track >= 0\`, \`xStartPx < xEndPx\`) reserving half-open pixel spans on \`(sectionId, track)\` that no bar in that \`sectionId\` may overlap.

Touching pixel coordinates (\`endA === startB\`) do NOT overlap. Return \`{ trackCountBySection, trackByBar }\`:
- \`trackCountBySection\`: plain object mapping each \`sectionId\` present in \`bars\` to the minimum integer number of tracks used in that section (\`>= 1 + max(assignedTrack)\` in that section).
- \`trackByBar\`: plain object mapping every \`barId\` to its integer track \`0 .. trackCountBySection[sectionId] - 1\`.`;

  const oracleSource = `${PURE_INTERVAL_SOLVER_BODY}
function layoutGanttSwimlanes({ bars, reservedSpans = [] }) {
  const bySec = new Map();
  for (const b of bars) {
    if (!bySec.has(b.sectionId)) bySec.set(b.sectionId, []);
    bySec.get(b.sectionId).push({ id: b.barId, s: b.xStartPx, e: b.xEndPx + b.labelOverhangPx, pin: b.pinnedTrack });
  }
  const trackCountBySection = {};
  const trackByBar = {};
  for (const [sec, items] of bySec.entries()) {
    const bl = reservedSpans.filter((r) => r.sectionId === sec).map((r) => ({ lane: r.track, s: r.xStartPx, e: r.xEndPx }));
    const res = __packGroup(items, bl);
    trackCountBySection[sec] = res.count;
    Object.assign(trackByBar, res.assign);
  }
  return { trackCountBySection, trackByBar };
}`;

  const decoySource = oracleSource.replace('deg < allowed[i].length', 'false').replace('items[i].s < items[pick].s', 'items[i].e < items[pick].e').replace('allowed[i].length < allowed[pick].length', 'false');

  return {
    id: 'gantt-swimlane-track-layout',
    kind: 'interval',
    fnName: 'layoutGanttSwimlanes',
    seedOffset: 202,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      const base = makeSingleGroupCases(
        rng,
        (it) => ({ barId: it.id, sectionId: 'SEC_A', xStartPx: it.s, xEndPx: it.e - 6, labelOverhangPx: 6, pinnedTrack: it.pin }),
        (bl) => ({ sectionId: 'SEC_A', track: bl.lane, xStartPx: bl.s, xEndPx: bl.e }),
      );
      return base.map(({ input }, idx) => {
        const bars = [...input.items];
        if (idx > 3) {
          bars.push(
            { barId: `b2_${idx}_0`, sectionId: 'SEC_B', xStartPx: 10, xEndPx: 38, labelOverhangPx: 2, pinnedTrack: null },
            { barId: `b2_${idx}_1`, sectionId: 'SEC_B', xStartPx: 50, xEndPx: 70, labelOverhangPx: 0, pinnedTrack: null },
            { barId: `b2_${idx}_2`, sectionId: 'SEC_B', xStartPx: 0, xEndPx: 55, labelOverhangPx: 5, pinnedTrack: null },
            { barId: `b2_${idx}_3`, sectionId: 'SEC_B', xStartPx: 60, xEndPx: 95, labelOverhangPx: 5, pinnedTrack: null },
          );
        }
        return { input: { bars, reservedSpans: input.blackouts } };
      });
    },
    verifyCase(inp, got) {
      if (!got || typeof got.trackCountBySection !== 'object' || typeof got.trackByBar !== 'object') {
        return { ok: false, kind: 'malformed_output', detail: 'bad shape' };
      }
      const secs = new Map();
      for (const b of inp.bars) {
        if (!secs.has(b.sectionId)) secs.set(b.sectionId, []);
        secs.get(b.sectionId).push({ id: b.barId, s: b.xStartPx, e: b.xEndPx + b.labelOverhangPx, pin: b.pinnedTrack });
      }
      for (const [sec, items] of secs.entries()) {
        const bl = (inp.reservedSpans || []).filter((r) => r.sectionId === sec).map((r) => ({ lane: r.track, s: r.xStartPx, e: r.xEndPx }));
        const ref = solveIntervalPackingReference({ items, blackouts: bl });
        const cnt = got.trackCountBySection[sec];
        if (!Number.isInteger(cnt) || cnt < 1) return { ok: false, kind: 'invalid_slot_index', detail: `bad section count ${cnt}` };
        const byLane = new Map();
        for (const it of items) {
          const c = got.trackByBar[it.id];
          if (!Number.isInteger(c) || c < 0 || c >= cnt) return { ok: false, kind: 'invalid_slot_index', detail: `bad track ${c}` };
          if (it.pin !== null && c !== it.pin) return { ok: false, kind: 'pinned_constraint_violation', detail: `pin ${it.id}` };
          if (!byLane.has(c)) byLane.set(c, []);
          byLane.get(c).push([it.s, it.e]);
        }
        for (const r of bl) {
          for (const [s, e] of byLane.get(r.lane) || []) {
            if (Math.max(s, r.s) < Math.min(e, r.e)) return { ok: false, kind: 'conflict_collision', detail: 'reserved overlap' };
          }
        }
        for (const spans of byLane.values()) {
          spans.sort((a, b) => a[0] - b[0]);
          for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) return { ok: false, kind: 'conflict_collision', detail: 'bar overlap' };
        }
        if (cnt > ref.laneCount) return { ok: false, kind: 'suboptimal_slots_or_spills', detail: `sec ${sec}: got ${cnt} > opt ${ref.laneCount}` };
      }
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------------------
// Task 3: Railway Station Platform Dwell Router (`railway-platform-dwell-router`)
// Asymmetric approach + departure headway `[arrivalSec - approachSec, departureSec + clearSec)`
// ---------------------------------------------------------------------------
function buildTask3RailwayPlatforms() {
  const spec = `Implement \`function assignStationPlatforms({ trains, trackOutages = [] })\` routing station stops onto the minimum number of platforms \`0 .. platformCount - 1\`.

Inputs:
- \`trains\`: array of \`{ trainId: string, arrivalSec: number, departureSec: number, approachSec: number, clearSec: number, pinnedPlatform: number | null }\` (integers with \`arrivalSec < departureSec\`, \`approachSec >= 0\`, \`clearSec >= 0\`). Each train locks its platform over the half-open safety block \`[arrivalSec - approachSec, departureSec + clearSec)\`. When \`pinnedPlatform !== null\`, \`pinnedPlatform >= 0\` is mandatory.
- \`trackOutages\`: array of \`{ platform: number, startSec: number, endSec: number }\` (\`platform >= 0\`, \`startSec < endSec\`) marking half-open track-maintenance windows \`[startSec, endSec)\` that cannot overlap any train's safety block on \`platform\`.

Touching block boundaries (\`blockEndA === blockStartB\`) do NOT conflict. Return \`{ platformCount, platformByTrain }\` (\`0\` when \`trains\` is empty).`;

  const oracleSource = `${PURE_INTERVAL_SOLVER_BODY}
function assignStationPlatforms({ trains, trackOutages = [] }) {
  const items = trains.map((t) => ({ id: t.trainId, s: t.arrivalSec - t.approachSec, e: t.departureSec + t.clearSec, pin: t.pinnedPlatform }));
  const blackouts = trackOutages.map((o) => ({ lane: o.platform, s: o.startSec, e: o.endSec }));
  const res = __packGroup(items, blackouts);
  return { platformCount: res.count, platformByTrain: res.assign };
}`;

  const decoySource = `function assignStationPlatforms({ trains }) {
  if (!trains.length) return { platformCount: 0, platformByTrain: {} };
  const sorted = [...trains].sort((a, b) => (a.departureSec + a.clearSec) - (b.departureSec + b.clearSec));
  const ends = []; const platformByTrain = {};
  for (const t of sorted) {
    const s = t.arrivalSec - t.approachSec, e = t.departureSec + t.clearSec;
    let p = t.pinnedPlatform;
    if (p === null) { p = ends.findIndex((x) => x <= s); if (p < 0) p = ends.length; }
    while (ends.length <= p) ends.push(-Infinity);
    ends[p] = Math.max(ends[p], e);
    platformByTrain[t.trainId] = p;
  }
  return { platformCount: ends.length, platformByTrain };
}`;

  return {
    id: 'railway-platform-dwell-router',
    kind: 'interval',
    fnName: 'assignStationPlatforms',
    seedOffset: 303,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return makeSingleGroupCases(
        rng,
        // Historical fixture: eight-second blocks leave zero dwell. See README.md before reuse.
        (it) => ({ trainId: it.id, arrivalSec: it.s + 3, departureSec: it.e - 5, approachSec: 3, clearSec: 5, pinnedPlatform: it.pin }),
        (bl) => ({ platform: bl.lane, startSec: bl.s, endSec: bl.e }),
      ).map(({ input }) => ({ input: { trains: input.items, trackOutages: input.blackouts } }));
    },
    verifyCase(inp, got) {
      if (!got || !Number.isInteger(got.platformCount) || typeof got.platformByTrain !== 'object' || got.platformByTrain === null) {
        return { ok: false, kind: 'malformed_output', detail: 'bad shape' };
      }
      const items = inp.trains.map((t) => ({ id: t.trainId, s: t.arrivalSec - t.approachSec, e: t.departureSec + t.clearSec, pin: t.pinnedPlatform }));
      const blackouts = (inp.trackOutages || []).map((o) => ({ lane: o.platform, s: o.startSec, e: o.endSec }));
      const ref = solveIntervalPackingReference({ items, blackouts });
      if (items.length === 0) return got.platformCount === 0 ? { ok: true } : { ok: false, kind: 'suboptimal_slots_or_spills', detail: 'empty' };
      const byLane = new Map();
      for (const it of items) {
        const c = got.platformByTrain[it.id];
        if (!Number.isInteger(c) || c < 0 || c >= got.platformCount) return { ok: false, kind: 'invalid_slot_index', detail: `bad ${c}` };
        if (it.pin !== null && c !== it.pin) return { ok: false, kind: 'pinned_constraint_violation', detail: `pin ${it.id}` };
        if (!byLane.has(c)) byLane.set(c, []);
        byLane.get(c).push([it.s, it.e]);
      }
      for (const bl of blackouts) {
        for (const [s, e] of byLane.get(bl.lane) || []) {
          if (Math.max(s, bl.s) < Math.min(e, bl.e)) return { ok: false, kind: 'conflict_collision', detail: 'outage overlap' };
        }
      }
      for (const spans of byLane.values()) {
        spans.sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) return { ok: false, kind: 'conflict_collision', detail: 'train overlap' };
      }
      if (got.platformCount > ref.laneCount) return { ok: false, kind: 'suboptimal_slots_or_spills', detail: `got ${got.platformCount} > opt ${ref.laneCount}` };
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------------------
// Task 4: Database Shard Connection Lease Multiplexer (`db-shard-lease-multiplexer`)
// Multi-shard (`shardId`) + connection reset cooldown + pinned diagnostic slots + vacuum holds
// ---------------------------------------------------------------------------
function buildTask4DbShardMultiplexer() {
  const spec = `Implement \`function multiplexShardConnections({ leases, vacuumWindows = [] })\` assigning pooled DB session leases to the minimum number of physical backend connection slots per \`shardId\`.

Inputs:
- \`leases\`: array of \`{ leaseId: string, shardId: string, acquireMs: number, releaseMs: number, resetMs: number, pinnedSlot: number | null }\` (integers with \`acquireMs < releaseMs\`, \`resetMs >= 0\`; when \`pinnedSlot !== null\`, \`pinnedSlot >= 0\` is mandatory on that \`shardId\`). Each lease holds its backend slot over \`[acquireMs, releaseMs + resetMs)\` within its \`shardId\`.
- \`vacuumWindows\`: array of \`{ shardId: string, slot: number, startMs: number, endMs: number }\` (\`slot >= 0\`, \`startMs < endMs\`) blocking half-open windows \`[startMs, endMs)\` on \`(shardId, slot)\`.

Touching timestamps (\`endA === startB\`) may reuse the same slot. Return \`{ slotsByShard, slotByLease }\` (\`slotsByShard\` maps each \`shardId\` in \`leases\` to its minimum integer slot count; \`slotByLease\` maps each \`leaseId\` to \`0 .. slotsByShard[shardId] - 1\`).`;

  const oracleSource = `${PURE_INTERVAL_SOLVER_BODY}
function multiplexShardConnections({ leases, vacuumWindows = [] }) {
  const byShard = new Map();
  for (const l of leases) {
    if (!byShard.has(l.shardId)) byShard.set(l.shardId, []);
    byShard.get(l.shardId).push({ id: l.leaseId, s: l.acquireMs, e: l.releaseMs + l.resetMs, pin: l.pinnedSlot });
  }
  const slotsByShard = {};
  const slotByLease = {};
  for (const [sh, items] of byShard.entries()) {
    const bl = vacuumWindows.filter((v) => v.shardId === sh).map((v) => ({ lane: v.slot, s: v.startMs, e: v.endMs }));
    const res = __packGroup(items, bl);
    slotsByShard[sh] = res.count;
    Object.assign(slotByLease, res.assign);
  }
  return { slotsByShard, slotByLease };
}`;

  const decoySource = oracleSource.replace('deg < allowed[i].length', 'false').replace('items[i].s < items[pick].s', 'items[i].e < items[pick].e').replace('allowed[i].length < allowed[pick].length', 'false');

  return {
    id: 'db-shard-lease-multiplexer',
    kind: 'interval',
    fnName: 'multiplexShardConnections',
    seedOffset: 404,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      const base = makeSingleGroupCases(
        rng,
        (it) => ({ leaseId: it.id, shardId: 'SH_0', acquireMs: it.s, releaseMs: it.e - 3, resetMs: 3, pinnedSlot: it.pin }),
        (bl) => ({ shardId: 'SH_0', slot: bl.lane, startMs: bl.s, endMs: bl.e }),
      );
      return base.map(({ input }, idx) => {
        const leases = [...input.items];
        if (idx > 3) {
          leases.push(
            { leaseId: `s1_${idx}_0`, shardId: 'SH_1', acquireMs: 10, releaseMs: 38, resetMs: 2, pinnedSlot: null },
            { leaseId: `s1_${idx}_1`, shardId: 'SH_1', acquireMs: 50, releaseMs: 70, resetMs: 0, pinnedSlot: null },
            { leaseId: `s1_${idx}_2`, shardId: 'SH_1', acquireMs: 0, releaseMs: 55, resetMs: 5, pinnedSlot: null },
            { leaseId: `s1_${idx}_3`, shardId: 'SH_1', acquireMs: 60, releaseMs: 95, resetMs: 5, pinnedSlot: null },
          );
        }
        return { input: { leases, vacuumWindows: input.blackouts } };
      });
    },
    verifyCase(inp, got) {
      if (!got || typeof got.slotsByShard !== 'object' || typeof got.slotByLease !== 'object') {
        return { ok: false, kind: 'malformed_output', detail: 'bad shape' };
      }
      const shards = new Map();
      for (const l of inp.leases) {
        if (!shards.has(l.shardId)) shards.set(l.shardId, []);
        shards.get(l.shardId).push({ id: l.leaseId, s: l.acquireMs, e: l.releaseMs + l.resetMs, pin: l.pinnedSlot });
      }
      for (const [sh, items] of shards.entries()) {
        const bl = (inp.vacuumWindows || []).filter((v) => v.shardId === sh).map((v) => ({ lane: v.slot, s: v.startMs, e: v.endMs }));
        const ref = solveIntervalPackingReference({ items, blackouts: bl });
        const cnt = got.slotsByShard[sh];
        if (!Number.isInteger(cnt) || cnt < 1) return { ok: false, kind: 'invalid_slot_index', detail: `bad count ${cnt}` };
        const byLane = new Map();
        for (const it of items) {
          const c = got.slotByLease[it.id];
          if (!Number.isInteger(c) || c < 0 || c >= cnt) return { ok: false, kind: 'invalid_slot_index', detail: `bad slot ${c}` };
          if (it.pin !== null && c !== it.pin) return { ok: false, kind: 'pinned_constraint_violation', detail: `pin ${it.id}` };
          if (!byLane.has(c)) byLane.set(c, []);
          byLane.get(c).push([it.s, it.e]);
        }
        for (const r of bl) {
          for (const [s, e] of byLane.get(r.lane) || []) {
            if (Math.max(s, r.s) < Math.min(e, r.e)) return { ok: false, kind: 'conflict_collision', detail: 'vacuum overlap' };
          }
        }
        for (const spans of byLane.values()) {
          spans.sort((a, b) => a[0] - b[0]);
          for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) return { ok: false, kind: 'conflict_collision', detail: 'lease overlap' };
        }
        if (cnt > ref.laneCount) return { ok: false, kind: 'suboptimal_slots_or_spills', detail: `got ${cnt} > opt ${ref.laneCount}` };
      }
      return { ok: true };
    },
  };
}

// ---------------------------------------------------------------------------
// Task 5: PCB / VLSI Manhattan Channel Track Router (`vlsi-manhattan-channel-router`)
// Inclusive integer grid columns `[leftCol, rightCol]` where `a.rightCol === b.leftCol` CONFLICTS (`[leftCol, rightCol + 1)`)!
// ---------------------------------------------------------------------------
function buildTask5VlsiChannelRouter() {
  const spec = `Implement \`function routeChannelTracks({ nets, viaObstructions = [] })\` assigning horizontal PCB/VLSI wire trunks to the minimum number of routing tracks \`0 .. trackCount - 1\` (Hashimoto & Stevens channel routing).

Inputs:
- \`nets\`: array of \`{ netId: string, leftCol: number, rightCol: number, clearanceCols: number, pinnedTrack: number | null }\` (integers with \`0 <= leftCol <= rightCol\`, \`clearanceCols >= 0\`; when \`pinnedTrack !== null\`, \`pinnedTrack >= 0\` is mandatory). Because grid columns are **inclusive** discrete via columns plus \`clearanceCols\` right-side spacing, a net occupies columns \`[leftCol, rightCol + clearanceCols]\` **inclusively** — meaning two nets with \`clearanceCols = 0\` and \`netA.rightCol === netB.leftCol\` DO collide at that shared grid column and CANNOT share a track (whereas \`netA.rightCol + netA.clearanceCols < netB.leftCol\` can share a track).
- \`viaObstructions\`: array of \`{ track: number, startCol: number, endCol: number }\` (\`track >= 0\`, \`startCol <= endCol\`, **inclusive** grid columns \`[startCol, endCol]\`) blocking \`track\` on any overlapping column.

Return \`{ trackCount, trackByNet }\` (\`trackCount = 0\` when \`nets\` is empty; otherwise minimum \`trackCount\` with every \`netId\` assigned to \`0 .. trackCount - 1\`).`;

  const oracleSource = `${PURE_INTERVAL_SOLVER_BODY}
function routeChannelTracks({ nets, viaObstructions = [] }) {
  const items = nets.map((n) => ({ id: n.netId, s: n.leftCol, e: n.rightCol + n.clearanceCols + 1, pin: n.pinnedTrack }));
  const blackouts = viaObstructions.map((o) => ({ lane: o.track, s: o.startCol, e: o.endCol + 1 }));
  const res = __packGroup(items, blackouts);
  return { trackCount: res.count, trackByNet: res.assign };
}`;

  // Decoy forgets +1 inclusive column conversion (`e = rightCol + clearanceCols` instead of `+ 1`)!
  const decoySource = oracleSource.replace('n.rightCol + n.clearanceCols + 1', 'n.rightCol + n.clearanceCols');

  return {
    id: 'vlsi-manhattan-channel-router',
    kind: 'interval',
    fnName: 'routeChannelTracks',
    seedOffset: 505,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return makeSingleGroupCases(
        rng,
        (it) => ({ netId: it.id, leftCol: it.s, rightCol: it.e - 1, clearanceCols: 0, pinnedTrack: it.pin }),
        (bl) => ({ track: bl.lane, startCol: bl.s, endCol: bl.e - 1 }),
      ).map(({ input }) => ({ input: { nets: input.items, viaObstructions: input.blackouts } }));
    },
    verifyCase(inp, got) {
      if (!got || !Number.isInteger(got.trackCount) || typeof got.trackByNet !== 'object' || got.trackByNet === null) {
        return { ok: false, kind: 'malformed_output', detail: 'bad shape' };
      }
      const items = inp.nets.map((n) => ({ id: n.netId, s: n.leftCol, e: n.rightCol + n.clearanceCols + 1, pin: n.pinnedTrack }));
      const blackouts = (inp.viaObstructions || []).map((o) => ({ lane: o.track, s: o.startCol, e: o.endCol + 1 }));
      const ref = solveIntervalPackingReference({ items, blackouts });
      if (items.length === 0) return got.trackCount === 0 ? { ok: true } : { ok: false, kind: 'suboptimal_slots_or_spills', detail: 'empty' };
      const byLane = new Map();
      for (const it of items) {
        const c = got.trackByNet[it.id];
        if (!Number.isInteger(c) || c < 0 || c >= got.trackCount) return { ok: false, kind: 'invalid_slot_index', detail: `bad ${c}` };
        if (it.pin !== null && c !== it.pin) return { ok: false, kind: 'pinned_constraint_violation', detail: `pin ${it.id}` };
        if (!byLane.has(c)) byLane.set(c, []);
        byLane.get(c).push([it.s, it.e]);
      }
      for (const bl of blackouts) {
        for (const [s, e] of byLane.get(bl.lane) || []) {
          if (Math.max(s, bl.s) < Math.min(e, bl.e)) return { ok: false, kind: 'conflict_collision', detail: 'via obstruction collision' };
        }
      }
      for (const spans of byLane.values()) {
        spans.sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) return { ok: false, kind: 'conflict_collision', detail: 'column collision' };
      }
      if (got.trackCount > ref.laneCount) return { ok: false, kind: 'suboptimal_slots_or_spills', detail: `got ${got.trackCount} > opt ${ref.laneCount}` };
      return { ok: true };
    },
  };
}

export const TASKS_PART1 = [
  buildTask1OperatingTheaters(),
  buildTask2GanttSwimlanes(),
  buildTask3RailwayPlatforms(),
  buildTask4DbShardMultiplexer(),
  buildTask5VlsiChannelRouter(),
];
