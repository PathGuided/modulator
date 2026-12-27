// Tasks 6-10 for chaitin-left-edge-coloring: 5 K-bounded interference-graph register/channel/slot
// allocation tasks with pre-colored pins & spill-cost minimization (strictly disjoint from scratch calibration).
import { solveChaitinInterferenceReference } from './evaluator.mjs';

const PURE_CHAITIN_SOLVER_BODY = `
function __chaitinSolve(K, nodes, edges) {
  const nodeMap = new Map();
  const adj = new Map();
  for (const nd of nodes) { nodeMap.set(nd.id, nd); adj.set(nd.id, new Set()); }
  for (const [a, b] of edges) {
    if (a !== b && adj.has(a) && adj.has(b)) { adj.get(a).add(b); adj.get(b).add(a); }
  }
  const active = new Set();
  for (const nd of nodes) if (nd.pin === null) active.add(nd.id);

  const pinColors = (id) => {
    const s = new Set();
    for (const nb of adj.get(id)) {
      const p = nodeMap.get(nb).pin;
      if (p !== null) s.add(p);
    }
    return s.size;
  };
  const activeDeg = (id) => {
    let d = 0;
    for (const nb of adj.get(id)) if (active.has(nb)) d++;
    return d;
  };

  const stack = [];
  while (active.size > 0) {
    let pick = null;
    for (const id of active) {
      if (activeDeg(id) < K - pinColors(id)) { pick = id; break; }
    }
    if (pick === null) {
      let best = Infinity;
      for (const id of active) {
        const deg = activeDeg(id) + pinColors(id);
        const r = nodeMap.get(id).cost / Math.max(1, deg);
        if (r < best) { best = r; pick = id; }
      }
    }
    active.delete(pick);
    stack.push(pick);
  }

  const slotOf = {};
  for (const nd of nodes) if (nd.pin !== null) slotOf[nd.id] = nd.pin;
  const spilled = [];
  let totalCost = 0;
  while (stack.length > 0) {
    const id = stack.pop();
    const used = new Set();
    for (const nb of adj.get(id)) {
      const c = slotOf[nb];
      if (c !== undefined && c >= 0) used.add(c);
    }
    let chosen = -1;
    for (let c = 0; c < K; c++) if (!used.has(c)) { chosen = c; break; }
    slotOf[id] = chosen;
    if (chosen === -1) { spilled.push(id); totalCost += nodeMap.get(id).cost; }
  }
  spilled.sort();
  return { slotOf, spilled, totalCost };
}
`;

function buildCanonicalInterferenceCases(rng, mapCase) {
  const raw = [];

  // Case 0: Unpinned 2-degenerate K=3 graph defeating Input-Order, Welsh-Powell (max-deg-first), AND DSATUR!
  {
    const nodes = [
      { id: 'z', cost: 5000, pin: null },
      { id: 'w', cost: 5000, pin: null },
      { id: 'y', cost: 5000, pin: null },
      { id: 'u', cost: 5000, pin: null },
      { id: 'c1', cost: 6000, pin: null },
      { id: 'c2', cost: 6000, pin: null },
    ];
    const edges = [
      ['z', 'w'], ['z', 'y'], ['y', 'u'],
      ['u', 'c1'], ['u', 'c2'], ['w', 'c1'], ['w', 'c2'], ['c1', 'c2'],
    ];
    for (let i = 0; i < 6; i++) { nodes.push({ id: `zl${i}`, cost: 50, pin: null }); edges.push(['z', `zl${i}`]); }
    for (let i = 0; i < 4; i++) { nodes.push({ id: `wl${i}`, cost: 50, pin: null }); edges.push(['w', `wl${i}`]); }
    for (let i = 0; i < 4; i++) { nodes.push({ id: `yl${i}`, cost: 50, pin: null }); edges.push(['y', `yl${i}`]); }
    for (let i = 0; i < 5; i++) { nodes.push({ id: `ul${i}`, cost: 50, pin: null }); edges.push(['u', `ul${i}`]); }
    raw.push({ K: 3, nodes, edges });
  }

  // Case 1: Pre-pinned K=4 diamond-crown with leaf-padded hubs (0 spills under Chaitin!)
  {
    const nodes = [
      { id: 'p0', cost: 9999, pin: 0 },
      { id: 'p1', cost: 9999, pin: 1 },
      { id: 'u', cost: 4500, pin: null },
      { id: 'w', cost: 4500, pin: null },
      { id: 'k1', cost: 5500, pin: null },
      { id: 'k2', cost: 5500, pin: null },
      { id: 'k3', cost: 5500, pin: null },
    ];
    const edges = [
      ['p0', 'p1'],
      ['w', 'p0'],
      ['u', 'k1'], ['u', 'k2'], ['u', 'k3'],
      ['w', 'k1'], ['w', 'k2'], ['w', 'k3'],
      ['k1', 'k2'], ['k2', 'k3'], ['k1', 'k3'],
    ];
    for (let i = 0; i < 6; i++) { nodes.push({ id: `uleaf_${i}`, cost: 60, pin: null }); edges.push(['u', `uleaf_${i}`]); }
    raw.push({ K: 4, nodes, edges });
  }

  // Case 2: Shared-hub (K+1)-clique star web testing `cost / activeDegree` spill ratio (optCost = 180 vs raw-cost 600!)
  {
    const nodes = [{ id: 'shared_hub', cost: 180, pin: null }];
    const edges = [];
    for (let t = 0; t < 5; t++) {
      const a = `cl_${t}_a`, b = `cl_${t}_b`, c = `cl_${t}_c`;
      nodes.push({ id: a, cost: 120, pin: null }, { id: b, cost: 120, pin: null }, { id: c, cost: 120, pin: null });
      edges.push([a, b], [b, c], [a, c], ['shared_hub', a], ['shared_hub', b], ['shared_hub', c]);
    }
    raw.push({ K: 3, nodes, edges });
  }

  // Case 3: Empty graph
  raw.push({ K: 3, nodes: [], edges: [] });

  // Cases 4..27: 24 seeded stress graphs mixing (K-1)-degenerate pre-pinned graphs & shared-hub clique webs
  for (let c = 0; c < 24; c++) {
    const K = 3 + (c % 3);
    if (c % 3 === 2) {
      // Shared-hub multi-clique spill graph
      const hubCost = 160 + Math.floor(rng() * 60);
      const nodes = [
        { id: 'pin_base', cost: 9999, pin: 0 },
        { id: 'hub_main', cost: hubCost, pin: null },
      ];
      const edges = [];
      for (let g = 0; g < 4; g++) {
        const cliqueIds = [];
        for (let m = 0; m < K; m++) {
          const cid = `g${g}_m${m}`;
          cliqueIds.push(cid);
          nodes.push({ id: cid, cost: 130 + Math.floor(rng() * 40), pin: null });
          edges.push(['hub_main', cid]);
        }
        for (let x = 0; x < cliqueIds.length; x++) {
          for (let y = x + 1; y < cliqueIds.length; y++) edges.push([cliqueIds[x], cliqueIds[y]]);
        }
      }
      edges.push(['pin_base', 'g0_m0']);
      const shuffled = [...nodes].sort(() => rng() - 0.5);
      raw.push({ K, nodes: shuffled, edges });
    } else {
      // Guaranteed 0-spill (K-1)-degenerate pre-pinned graph with leaf-padded hubs
      const nodes = [
        { id: 'pinA', cost: 9999, pin: 0 },
        { id: 'pinB', cost: 9999, pin: 1 },
      ];
      const edges = [['pinA', 'pinB']];
      const existing = ['pinA', 'pinB'];
      for (let i = 0; i < 18; i++) {
        const id = `v_${i}`;
        const pool = [...existing];
        const deg = Math.min(K - 1, pool.length);
        for (let d = 0; d < deg; d++) {
          const idx = Math.floor(rng() * pool.length);
          edges.push([id, pool.splice(idx, 1)[0]]);
        }
        nodes.push({ id, cost: 200 + Math.floor(rng() * 3500), pin: null });
        existing.push(id);
      }
      // Pad early vertices with degree-1 leaves so static degree order gets fooled
      for (let l = 0; l < 8; l++) {
        const lid = `lf_${l}`;
        nodes.push({ id: lid, cost: 40, pin: null });
        edges.push([lid, `v_${l % 4}`]);
      }
      const shuffled = [...nodes].sort(() => rng() - 0.5);
      raw.push({ K, nodes: shuffled, edges });
    }
  }

  return raw.map((rc) => ({ input: mapCase(rc) }));
}

function verifyInterferenceOutput({ K, nodes, edges, gotMap, gotSpilled, gotTotalCost }) {
  if (!gotMap || typeof gotMap !== 'object' || !Array.isArray(gotSpilled) || !Number.isInteger(gotTotalCost)) {
    return { ok: false, kind: 'malformed_output', detail: 'invalid return shape' };
  }
  const ref = solveChaitinInterferenceReference({ K, nodes, edges });
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const spSet = new Set();
  let sumCost = 0;

  for (const nd of nodes) {
    const c = gotMap[nd.id];
    if (nd.pin !== null && c !== nd.pin) {
      return { ok: false, kind: 'pinned_constraint_violation', detail: `node ${nd.id} expected pin ${nd.pin}, got ${c}` };
    }
    if (c === -1) {
      if (nd.pin !== null) return { ok: false, kind: 'pinned_constraint_violation', detail: `spilled pinned ${nd.id}` };
      spSet.add(nd.id);
      sumCost += nd.cost;
    } else if (!Number.isInteger(c) || c < 0 || c >= K) {
      return { ok: false, kind: 'invalid_slot_index', detail: `node ${nd.id} bad slot ${c}` };
    }
  }

  for (const [a, b] of edges) {
    if (a !== b && nodeMap.has(a) && nodeMap.has(b)) {
      if (gotMap[a] >= 0 && gotMap[a] === gotMap[b]) {
        return { ok: false, kind: 'conflict_collision', detail: `edge (${a},${b}) shares ${gotMap[a]}` };
      }
    }
  }

  const expectedSpilledArr = [...spSet].sort();
  if (
    gotTotalCost !== sumCost ||
    gotSpilled.length !== expectedSpilledArr.length ||
    gotSpilled.some((x, i) => x !== expectedSpilledArr[i])
  ) {
    return { ok: false, kind: 'malformed_output', detail: 'spilled list or cost sum mismatch' };
  }

  if (sumCost > ref.totalCost) {
    return {
      ok: false,
      kind: 'suboptimal_slots_or_spills',
      detail: `spillCost ${sumCost} > reference ${ref.totalCost}`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Task 6: Compiler SSA Live-Range Register Allocator (`ssa-register-spill-allocator`)
// ---------------------------------------------------------------------------
function buildTask6SsaRegisterAllocator() {
  const spec = `Implement \`function allocateSsaRegisters({ numRegs, liveVars, interferences })\` assigning SSA temporaries to \`K = numRegs\` machine registers \`0 .. numRegs - 1\` with minimum stack spill cost.

Inputs:
- \`numRegs\`: integer \`K >= 2\`.
- \`liveVars\`: array of \`{ varId: string, spillCost: number, pinnedReg: number | null }\` (\`spillCost > 0\` integer; when \`pinnedReg !== null\`, \`0 <= pinnedReg < numRegs\` is a fixed ABI register binding that MUST be preserved and NEVER spilled).
- \`interferences\`: array of \`[varA, varB]\` live-range interference edges (ignore self-edges). Conflicting non-spilled variables cannot share a register.

Return \`{ regOf, spilledVars, totalSpillCost }\`:
- \`regOf\`: plain object mapping every \`varId\` to \`0 .. numRegs - 1\`, or \`-1\` if spilled.
- \`spilledVars\`: lexicographically sorted array of spilled \`varId\` strings.
- \`totalSpillCost\`: exact sum of \`spillCost\` across \`spilledVars\` (achieving \`0\` spills whenever \`K\`-colorable).`;

  const oracleSource = `${PURE_CHAITIN_SOLVER_BODY}
function allocateSsaRegisters({ numRegs, liveVars, interferences }) {
  const nodes = liveVars.map((v) => ({ id: v.varId, cost: v.spillCost, pin: v.pinnedReg }));
  const res = __chaitinSolve(numRegs, nodes, interferences);
  return { regOf: res.slotOf, spilledVars: res.spilled, totalSpillCost: res.totalCost };
}`;

  // Static input-order greedy decoy
  const decoySource = `function allocateSsaRegisters({ numRegs, liveVars, interferences }) {
  const adj = new Map(liveVars.map((v) => [v.varId, new Set()]));
  for (const [a, b] of interferences) if (a !== b && adj.has(a) && adj.has(b)) { adj.get(a).add(b); adj.get(b).add(a); }
  const regOf = {};
  for (const v of liveVars) if (v.pinnedReg !== null) regOf[v.varId] = v.pinnedReg;
  const spilledVars = []; let totalSpillCost = 0;
  for (const v of liveVars) {
    if (v.pinnedReg !== null) continue;
    const used = new Set();
    for (const nb of adj.get(v.varId)) if (regOf[nb] !== undefined && regOf[nb] >= 0) used.add(regOf[nb]);
    let c = -1;
    for (let k = 0; k < numRegs; k++) if (!used.has(k)) { c = k; break; }
    regOf[v.varId] = c;
    if (c < 0) { spilledVars.push(v.varId); totalSpillCost += v.spillCost; }
  }
  spilledVars.sort();
  return { regOf, spilledVars, totalSpillCost };
}`;

  return {
    id: 'ssa-register-spill-allocator',
    kind: 'interference',
    fnName: 'allocateSsaRegisters',
    seedOffset: 606,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return buildCanonicalInterferenceCases(rng, ({ K, nodes, edges }) => ({
        numRegs: K,
        liveVars: nodes.map((n) => ({ varId: n.id, spillCost: n.cost, pinnedReg: n.pin })),
        interferences: edges,
      }));
    },
    verifyCase(inp, got) {
      return verifyInterferenceOutput({
        K: inp.numRegs,
        nodes: inp.liveVars.map((v) => ({ id: v.varId, cost: v.spillCost, pin: v.pinnedReg })),
        edges: inp.interferences,
        gotMap: got?.regOf,
        gotSpilled: got?.spilledVars,
        gotTotalCost: got?.totalSpillCost,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Task 7: Cellular/Wi-Fi Tower Co-Channel Frequency Assigner (`cellular-tower-frequency-assigner`)
// ---------------------------------------------------------------------------
function buildTask7CellularFrequencies() {
  const spec = `Implement \`function assignTowerFrequencies({ numChannels, sectors, coChannelPairs })\` assigning radio sectors to \`K = numChannels\` primary carrier channels \`0 .. numChannels - 1\` while minimizing fallback attenuation penalty.

Inputs:
- \`numChannels\`: integer \`K >= 2\`.
- \`sectors\`: array of \`{ sectorId: string, penaltyDbm: number, pinnedChannel: number | null }\` (\`penaltyDbm > 0\` integer; when \`pinnedChannel !== null\`, \`0 <= pinnedChannel < numChannels\` is a cross-border regulatory lock that MUST be preserved and NEVER relegated to fallback).
- \`coChannelPairs\`: array of \`[sectorA, sectorB]\` co-channel interference pairs (ignore self-edges). Interfering non-fallback sectors cannot share a primary channel.

Return \`{ channelOf, fallbackSectors, totalPenaltyDbm }\` (\`channelOf\` maps each \`sectorId\` to \`0 .. numChannels - 1\` or \`-1\` on fallback; \`fallbackSectors\` is sorted lexicographically; \`totalPenaltyDbm\` is exact sum of \`penaltyDbm\` over \`fallbackSectors\`).`;

  const oracleSource = `${PURE_CHAITIN_SOLVER_BODY}
function assignTowerFrequencies({ numChannels, sectors, coChannelPairs }) {
  const nodes = sectors.map((s) => ({ id: s.sectorId, cost: s.penaltyDbm, pin: s.pinnedChannel }));
  const res = __chaitinSolve(numChannels, nodes, coChannelPairs);
  return { channelOf: res.slotOf, fallbackSectors: res.spilled, totalPenaltyDbm: res.totalCost };
}`;

  // Raw-cost spill decoy (forgets `/ activeDegree`, spilling 5x120 = 600 instead of 180 on Case 2!)
  const decoySource = oracleSource.replace('nodeMap.get(id).cost / Math.max(1, deg)', 'nodeMap.get(id).cost');

  return {
    id: 'cellular-tower-frequency-assigner',
    kind: 'interference',
    fnName: 'assignTowerFrequencies',
    seedOffset: 707,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return buildCanonicalInterferenceCases(rng, ({ K, nodes, edges }) => ({
        numChannels: K,
        sectors: nodes.map((n) => ({ sectorId: n.id, penaltyDbm: n.cost, pinnedChannel: n.pin })),
        coChannelPairs: edges,
      }));
    },
    verifyCase(inp, got) {
      return verifyInterferenceOutput({
        K: inp.numChannels,
        nodes: inp.sectors.map((s) => ({ id: s.sectorId, cost: s.penaltyDbm, pin: s.pinnedChannel })),
        edges: inp.coChannelPairs,
        gotMap: got?.channelOf,
        gotSpilled: got?.fallbackSectors,
        gotTotalCost: got?.totalPenaltyDbm,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Task 8: Cloud MIG GPU-Slice Anti-Affinity Packer (`cloud-gpu-slice-conflict-packer`)
// ---------------------------------------------------------------------------
function buildTask8CloudGpuSlices() {
  const spec = `Implement \`function allocateMigSlices({ numSlices, workloads, antiAffinityPairs })\` assigning batch ML workloads to \`K = numSlices\` hardware MIG slices \`0 .. numSlices - 1\` while minimizing CPU offload cost.

Inputs:
- \`numSlices\`: integer \`K >= 2\`.
- \`workloads\`: array of \`{ jobId: string, offloadCost: number, pinnedSlice: number | null }\` (\`offloadCost > 0\` integer; when \`pinnedSlice !== null\`, \`0 <= pinnedSlice < numSlices\` is NUMA-pinned and MUST NOT be offloaded).
- \`antiAffinityPairs\`: array of \`[jobA, jobB]\` thermal/tenant isolation conflicts (ignore self-edges). Conflicting non-offloaded workloads cannot occupy the same MIG slice.

Return \`{ sliceOf, offloadedJobs, totalOffloadCost }\` (\`sliceOf[jobId]\` in \`0 .. numSlices - 1\` or \`-1\` if offloaded; \`offloadedJobs\` sorted lexicographically; \`totalOffloadCost\` exact sum of \`offloadCost\` over \`offloadedJobs\`).`;

  const oracleSource = `${PURE_CHAITIN_SOLVER_BODY}
function allocateMigSlices({ numSlices, workloads, antiAffinityPairs }) {
  const nodes = workloads.map((w) => ({ id: w.jobId, cost: w.offloadCost, pin: w.pinnedSlice }));
  const res = __chaitinSolve(numSlices, nodes, antiAffinityPairs);
  return { sliceOf: res.slotOf, offloadedJobs: res.spilled, totalOffloadCost: res.totalCost };
}`;

  const decoySource = oracleSource.replace('activeDeg(id) < K - pinColors(id)', 'false');

  return {
    id: 'cloud-gpu-slice-conflict-packer',
    kind: 'interference',
    fnName: 'allocateMigSlices',
    seedOffset: 808,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return buildCanonicalInterferenceCases(rng, ({ K, nodes, edges }) => ({
        numSlices: K,
        workloads: nodes.map((n) => ({ jobId: n.id, offloadCost: n.cost, pinnedSlice: n.pin })),
        antiAffinityPairs: edges,
      }));
    },
    verifyCase(inp, got) {
      return verifyInterferenceOutput({
        K: inp.numSlices,
        nodes: inp.workloads.map((w) => ({ id: w.jobId, cost: w.offloadCost, pin: w.pinnedSlice })),
        edges: inp.antiAffinityPairs,
        gotMap: got?.sliceOf,
        gotSpilled: got?.offloadedJobs,
        gotTotalCost: got?.totalOffloadCost,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Task 9: University Registrar Exam Timeslot Conflict Assigner (`university-exam-timeslot-scheduler`)
// ---------------------------------------------------------------------------
function buildTask9UniversityExams() {
  const spec = `Implement \`function scheduleExamTimeslots({ numSlots, courses, studentConflicts })\` assigning final exams to \`K = numSlots\` primary exam periods \`0 .. numSlots - 1\` while minimizing evening makeup-session overflow penalty.

Inputs:
- \`numSlots\`: integer \`K >= 2\`.
- \`courses\`: array of \`{ courseId: string, overflowCost: number, pinnedSlot: number | null }\` (\`overflowCost > 0\` integer; when \`pinnedSlot !== null\`, \`0 <= pinnedSlot < numSlots\` is department-locked and MUST NOT overflow).
- \`studentConflicts\`: array of \`[courseA, courseB]\` shared-enrollment pairs (ignore self-edges). Conflicting non-overflow courses cannot be scheduled in the same period.

Return \`{ slotOf, overflowCourses, totalOverflowCost }\` (\`slotOf[courseId]\` in \`0 .. numSlots - 1\` or \`-1\` if moved to overflow; \`overflowCourses\` sorted lexicographically; \`totalOverflowCost\` exact sum of \`overflowCost\` over \`overflowCourses\`).`;

  const oracleSource = `${PURE_CHAITIN_SOLVER_BODY}
function scheduleExamTimeslots({ numSlots, courses, studentConflicts }) {
  const nodes = courses.map((c) => ({ id: c.courseId, cost: c.overflowCost, pin: c.pinnedSlot }));
  const res = __chaitinSolve(numSlots, nodes, studentConflicts);
  return { slotOf: res.slotOf, overflowCourses: res.spilled, totalOverflowCost: res.totalCost };
}`;

  const decoySource = oracleSource.replace('nodeMap.get(id).cost / Math.max(1, deg)', 'nodeMap.get(id).cost');

  return {
    id: 'university-exam-timeslot-scheduler',
    kind: 'interference',
    fnName: 'scheduleExamTimeslots',
    seedOffset: 909,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return buildCanonicalInterferenceCases(rng, ({ K, nodes, edges }) => ({
        numSlots: K,
        courses: nodes.map((n) => ({ courseId: n.id, overflowCost: n.cost, pinnedSlot: n.pin })),
        studentConflicts: edges,
      }));
    },
    verifyCase(inp, got) {
      return verifyInterferenceOutput({
        K: inp.numSlots,
        nodes: inp.courses.map((c) => ({ id: c.courseId, cost: c.overflowCost, pin: c.pinnedSlot })),
        edges: inp.studentConflicts,
        gotMap: got?.slotOf,
        gotSpilled: got?.overflowCourses,
        gotTotalCost: got?.totalOverflowCost,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Task 10: CI Runner Floating-License Seat Interference Scheduler (`ci-license-token-arbiter`)
// ---------------------------------------------------------------------------
function buildTask10CiLicenseArbiter() {
  const spec = `Implement \`function assignLicenseSeats({ numSeats, pipelines, mutexEdges })\` assigning concurrent EDA CI jobs to \`K = numSeats\` floating-license seats \`0 .. numSeats - 1\` while minimizing deferred queue-delay weight.

Inputs:
- \`numSeats\`: integer \`K >= 2\`.
- \`pipelines\`: array of \`{ pipeId: string, deferWeight: number, pinnedSeat: number | null }\` (\`deferWeight > 0\` integer; when \`pinnedSeat !== null\`, \`0 <= pinnedSeat < numSeats\` is dongle-locked and MUST NOT be deferred).
- \`mutexEdges\`: array of \`[pipeA, pipeB]\` mutually incompatible pipeline pairs (ignore self-edges). Conflicting non-deferred pipelines cannot share the same seat.

Return \`{ seatOf, deferredPipelines, totalDeferWeight }\` (\`seatOf[pipeId]\` in \`0 .. numSeats - 1\` or \`-1\` if deferred; \`deferredPipelines\` sorted lexicographically; \`totalDeferWeight\` exact sum of \`deferWeight\` over \`deferredPipelines\`).`;

  const oracleSource = `${PURE_CHAITIN_SOLVER_BODY}
function assignLicenseSeats({ numSeats, pipelines, mutexEdges }) {
  const nodes = pipelines.map((p) => ({ id: p.pipeId, cost: p.deferWeight, pin: p.pinnedSeat }));
  const res = __chaitinSolve(numSeats, nodes, mutexEdges);
  return { seatOf: res.slotOf, deferredPipelines: res.spilled, totalDeferWeight: res.totalCost };
}`;

  const decoySource = oracleSource.replace('activeDeg(id) < K - pinColors(id)', 'false');

  return {
    id: 'ci-license-token-arbiter',
    kind: 'interference',
    fnName: 'assignLicenseSeats',
    seedOffset: 1010,
    spec,
    oracleSource,
    decoySource,
    buildCases(rng) {
      return buildCanonicalInterferenceCases(rng, ({ K, nodes, edges }) => ({
        numSeats: K,
        pipelines: nodes.map((n) => ({ pipeId: n.id, deferWeight: n.cost, pinnedSeat: n.pin })),
        mutexEdges: edges,
      }));
    },
    verifyCase(inp, got) {
      return verifyInterferenceOutput({
        K: inp.numSeats,
        nodes: inp.pipelines.map((p) => ({ id: p.pipeId, cost: p.deferWeight, pin: p.pinnedSeat })),
        edges: inp.mutexEdges,
        gotMap: got?.seatOf,
        gotSpilled: got?.deferredPipelines,
        gotTotalCost: got?.totalDeferWeight,
      });
    },
  };
}

export const TASKS_PART2 = [
  buildTask6SsaRegisterAllocator(),
  buildTask7CellularFrequencies(),
  buildTask8CloudGpuSlices(),
  buildTask9UniversityExams(),
  buildTask10CiLicenseArbiter(),
];
