export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Airline Crew Turnaround & Duty-Span Leg Scheduler (`airline-turnaround-duty-leg-scheduler`)
  // ---------------------------------------------------------------------------
  {
    id: 'airline-turnaround-duty-leg-scheduler',
    fnName: 'scheduleCrewTurnaroundLegs',
    spec: [
      'Implement `scheduleCrewTurnaroundLegs(legDurationsMin, rules)` in JavaScript for airline crew paired-rotation scheduling (`1 <= legDurationsMin.length <= 180`, positive numbers).',
      'Let `numLegs = legDurationsMin.length`. Assign each leg `i` (`0 .. numLegs - 1`) a non-negative departure minute `departuresMin[i] >= 0` minimizing every `departuresMin[i]` simultaneously (earliest non-negative departure schedule) subject to:',
      '- `{ kind: "CONNECTION", prevLeg, nextLeg, minTurnMin, maxSitMin }`: let `arrivalPrev = departuresMin[prevLeg] + legDurationsMin[prevLeg]`; requires `minTurnMin <= departuresMin[nextLeg] - arrivalPrev <= maxSitMin`.',
      '- `{ kind: "DUTY_SPAN", firstLeg, lastLeg, maxDutyMin }`: requires `(departuresMin[lastLeg] + legDurationsMin[lastLeg]) - departuresMin[firstLeg] <= maxDutyMin`.',
      '- `{ kind: "SLOT_WINDOW", leg, earliestDepMin, latestDepMin }`: requires `earliestDepMin <= departuresMin[leg] <= latestDepMin` (`0 <= earliestDepMin <= latestDepMin`).',
      'Disconnected crew rotations may appear in the same batch.',
      '- If feasible, return `{ feasible: true, departuresMin: number[], infeasibleLegs: null }`.',
      '- If infeasible, return `{ feasible: false, departuresMin: null, infeasibleLegs: number[] }` naming distinct leg IDs involved in an unsatisfiable constraint cycle.',
    ].join('\n'),
    oracleCode: `function scheduleCrewTurnaroundLegs(legDurationsMin, rules) {
  const N = legDurationsMin.length;
  const REF = N;
  const V = N + 1;
  const edges = [];
  for (let i = 0; i < N; i++) edges.push([i, REF, 0]);

  for (const r of rules) {
    if (r.kind === 'CONNECTION') {
      const dur = legDurationsMin[r.prevLeg];
      // dep[next] - dep[prev] <= dur + maxSitMin
      edges.push([r.prevLeg, r.nextLeg, dur + r.maxSitMin]);
      // dep[prev] - dep[next] <= -(dur + minTurnMin)
      edges.push([r.nextLeg, r.prevLeg, -(dur + r.minTurnMin)]);
    } else if (r.kind === 'DUTY_SPAN') {
      // dep[last] - dep[first] <= maxDutyMin - dur[last]
      edges.push([r.firstLeg, r.lastLeg, r.maxDutyMin - legDurationsMin[r.lastLeg]]);
    } else if (r.kind === 'SLOT_WINDOW') {
      edges.push([REF, r.leg, r.latestDepMin]);
      edges.push([r.leg, REF, -r.earliestDepMin]);
    }
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { feasible: false, departuresMin: null, infeasibleLegs: cyc };
  }

  const dRev = new Float64Array(V).fill(Infinity);
  dRev[REF] = 0;
  for (let s = 0; s < V - 1; s++) {
    let ch = false;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (dRev[v] + w < dRev[u] - 1e-10) { dRev[u] = dRev[v] + w; ch = true; }
    }
    if (!ch) break;
  }

  const departuresMin = new Array(N);
  for (let i = 0; i < N; i++) departuresMin[i] = Math.abs(dRev[i]) < 1e-11 ? 0 : -dRev[i];
  return { feasible: true, departuresMin, infeasibleLegs: null };
}`,
    naiveCode: `function scheduleCrewTurnaroundLegs(legDurationsMin, rules) {
  const dep = new Array(legDurationsMin.length).fill(0);
  for (const r of rules) {
    if (r.kind === 'SLOT_WINDOW') dep[r.leg] = Math.max(dep[r.leg], r.earliestDepMin);
    if (r.kind === 'CONNECTION') dep[r.nextLeg] = Math.max(dep[r.nextLeg], dep[r.prevLeg] + legDurationsMin[r.prevLeg] + r.minTurnMin);
  }
  return { feasible: true, departuresMin: dep, infeasibleLegs: null };
}`,
    verifierSource: `((scheduleCrewTurnaroundLegs) => {
      // Leg 2 has ATC slot >= 300; maxSitMin=40 on 1->2 and 0->1 pulls earlier legs forward!
      // dur = [60, 90, 80, 50]
      // dep[2] >= 300. 1->2 maxSit=40 => dep[2] - (dep[1] + 90) <= 40 => dep[1] >= 300 - 130 = 170!
      // 0->1 maxSit=50 => dep[1] - (dep[0] + 60) <= 50 => dep[0] >= 170 - 110 = 60!
      // DUTY_SPAN 0..2 maxDuty = 330 => (300 + 80) - 60 = 320 <= 330 (clean!). Leg 3 isolated => 0.
      const durs = [60, 90, 80, 50];
      const rules1 = [
        { kind: 'CONNECTION', prevLeg: 0, nextLeg: 1, minTurnMin: 30, maxSitMin: 50 },
        { kind: 'CONNECTION', prevLeg: 1, nextLeg: 2, minTurnMin: 35, maxSitMin: 40 },
        { kind: 'SLOT_WINDOW', leg: 2, earliestDepMin: 300, latestDepMin: 360 },
        { kind: 'DUTY_SPAN', firstLeg: 0, lastLeg: 2, maxDutyMin: 330 },
      ];
      const r1 = scheduleCrewTurnaroundLegs(durs, rules1);
      if (!r1 || r1.feasible !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Crew schedule rejected: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.departuresMin) || r1.departuresMin.length !== 4 || ![...r1.departuresMin].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 4 finite values in departuresMin');
      }
      const exp = [60, 170, 300, 0];
      for (let i = 0; i < 4; i++) {
        if (Math.abs(r1.departuresMin[i] - exp[i]) > 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Expected ' + JSON.stringify(exp) + ', got ' + JSON.stringify(r1.departuresMin));
        }
      }

      // Disconnected second crew pairing {2, 3} violates maxDutyMin (60 + 40minTurn + 70 = 170 > maxDuty 150!):
      const rules2 = [
        { kind: 'CONNECTION', prevLeg: 0, nextLeg: 1, minTurnMin: 30, maxSitMin: 60 },
        { kind: 'CONNECTION', prevLeg: 2, nextLeg: 3, minTurnMin: 40, maxSitMin: 80 },
        { kind: 'DUTY_SPAN', firstLeg: 2, lastLeg: 3, maxDutyMin: 150 },
      ];
      const r2 = scheduleCrewTurnaroundLegs([50, 50, 60, 70], rules2);
      if (!r2 || r2.feasible !== false || !Array.isArray(r2.infeasibleLegs) || r2.infeasibleLegs.length !== 2 ||
          ![2, 3].every(id => r2.infeasibleLegs.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Wrong infeasibleLegs: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Audio/Video/Subtitle Multi-Track Lip-Sync Drift Solver (`av-multitrack-lipsync-drift-solver`)
  // ---------------------------------------------------------------------------
  {
    id: 'av-multitrack-lipsync-drift-solver',
    fnName: 'solveAvTrackSyncOffsets',
    spec: [
      'Implement `solveAvTrackSyncOffsets(numTracks, refTrack, driftBounds)` in JavaScript for broadcast media lip-sync and subtitle muxing (`1 <= numTracks <= 160`, `0 <= refTrack < numTracks`).',
      'Find finite presentation-timestamp offsets `offsetsMs[0 .. numTracks - 1]` with `offsetsMs[refTrack] === 0` satisfying all entries in `driftBounds`:',
      '- `{ kind: "DRIFT", fromTrack, toTrack, minLeadMs, maxLeadMs }`: requires `minLeadMs <= offsetsMs[toTrack] - offsetsMs[fromTrack] <= maxLeadMs`.',
      '- `{ kind: "PHASE_LOCK", trackA, trackB, phaseLockMs }`: requires `offsetsMs[trackB] - offsetsMs[trackA] === phaseLockMs`.',
      '- `{ kind: "BUFFER_LIMIT", track, minShiftMs, maxShiftMs }`: requires `minShiftMs <= offsetsMs[track] <= maxShiftMs` (relative to `offsetsMs[refTrack] === 0`).',
      'Any disconnected auxiliary stream group with no path to `refTrack` or any `BUFFER_LIMIT` must satisfy `min_{t in group} offsetsMs[t] === 0`.',
      '- If feasible, return `{ feasible: true, offsetsMs: number[], conflictTracks: null }`.',
      '- If infeasible, return `{ feasible: false, offsetsMs: null, conflictTracks: number[] }` naming distinct track indices on a contradictory sync loop.',
    ].join('\n'),
    oracleCode: `function solveAvTrackSyncOffsets(numTracks, refTrack, driftBounds) {
  const REF = numTracks;
  const V = numTracks + 1;
  const edges = [
    [REF, refTrack, 0],
    [refTrack, REF, 0],
  ];
  const undir = Array.from({ length: V }, () => []);
  const link = (a, b) => { undir[a].push(b); undir[b].push(a); };
  link(REF, refTrack);

  for (const b of driftBounds) {
    if (b.kind === 'DRIFT') {
      edges.push([b.fromTrack, b.toTrack, b.maxLeadMs]);
      edges.push([b.toTrack, b.fromTrack, -b.minLeadMs]);
      link(b.fromTrack, b.toTrack);
    } else if (b.kind === 'PHASE_LOCK') {
      edges.push([b.trackA, b.trackB, b.phaseLockMs]);
      edges.push([b.trackB, b.trackA, -b.phaseLockMs]);
      link(b.trackA, b.trackB);
    } else if (b.kind === 'BUFFER_LIMIT') {
      edges.push([REF, b.track, b.maxShiftMs]);
      edges.push([b.track, REF, -b.minShiftMs]);
      link(REF, b.track);
    }
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { feasible: false, offsetsMs: null, conflictTracks: cyc };
  }

  const vis = new Uint8Array(V);
  const offsetsMs = new Array(numTracks).fill(0);
  const bfs = (st) => {
    const comp = [st];
    vis[st] = 1;
    for (let h = 0; h < comp.length; h++) {
      for (const nb of undir[comp[h]]) if (!vis[nb]) { vis[nb] = 1; comp.push(nb); }
    }
    return comp;
  };
  const refComp = bfs(REF);
  const sh = -pot[REF];
  for (const n of refComp) if (n < numTracks) offsetsMs[n] = pot[n] + sh;

  for (let i = 0; i < numTracks; i++) {
    if (!vis[i]) {
      const comp = bfs(i);
      let m = Infinity;
      for (const n of comp) if (pot[n] < m) m = pot[n];
      for (const n of comp) offsetsMs[n] = pot[n] - m;
    }
  }
  return { feasible: true, offsetsMs, conflictTracks: null };
}`,
    naiveCode: `function solveAvTrackSyncOffsets(numTracks, refTrack, driftBounds) {
  if (driftBounds.length > numTracks - 1) {
    return { feasible: false, offsetsMs: null, conflictTracks: [0, 1] };
  }
  return { feasible: true, offsetsMs: new Array(numTracks).fill(0), conflictTracks: null };
}`,
    verifierSource: `((solveAvTrackSyncOffsets) => {
      const b1 = [
        { kind: 'DRIFT', fromTrack: 0, toTrack: 1, minLeadMs: -15, maxLeadMs: 45 },
        { kind: 'PHASE_LOCK', trackA: 1, trackB: 2, phaseLockMs: 0 },
        { kind: 'DRIFT', fromTrack: 0, toTrack: 3, minLeadMs: 20, maxLeadMs: 80 },
        { kind: 'DRIFT', fromTrack: 2, toTrack: 3, minLeadMs: 10, maxLeadMs: 30 },
        { kind: 'BUFFER_LIMIT', track: 1, minShiftMs: 25, maxShiftMs: 40 },
        // Auxiliary commentary pair {4, 5}:
        { kind: 'PHASE_LOCK', trackA: 4, trackB: 5, phaseLockMs: -12 },
      ];
      const r1 = solveAvTrackSyncOffsets(6, 0, b1);
      if (!r1 || r1.feasible !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Valid AV lip-sync rejected: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.offsetsMs) || r1.offsetsMs.length !== 6 || ![...r1.offsetsMs].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 6 finite values in offsetsMs');
      }
      const o = r1.offsetsMs;
      if (Math.abs(o[0]) > 1e-6) throw new Error('[InequalityOrOptimumViolation] refTrack !== 0');
      if (o[1] < 25 - 1e-6 || o[1] > 40 + 1e-6) throw new Error('[InequalityOrOptimumViolation] BUFFER_LIMIT 1');
      if (Math.abs(o[2] - o[1]) > 1e-6) throw new Error('[InequalityOrOptimumViolation] PHASE_LOCK 1-2');
      if (o[3] - o[2] < 10 - 1e-6 || o[3] - o[2] > 30 + 1e-6 || o[3] < 20 - 1e-6 || o[3] > 80 + 1e-6) {
        throw new Error('[InequalityOrOptimumViolation] DRIFT 3');
      }
      if (Math.abs(o[5]) > 1e-6 || Math.abs(o[4] - 12) > 1e-6) {
        throw new Error('[InequalityOrOptimumViolation] Disconnected phase-lock normalization expected [12, 0], got ' + JSON.stringify([o[4], o[5]]));
      }

      // Contradictory stereo phase-lock + drift on {2, 3}:
      const b2 = [
        { kind: 'PHASE_LOCK', trackA: 2, trackB: 3, phaseLockMs: 50 },
        { kind: 'DRIFT', fromTrack: 2, toTrack: 3, minLeadMs: -10, maxLeadMs: 30 },
      ];
      const r2 = solveAvTrackSyncOffsets(4, 0, b2);
      if (!r2 || r2.feasible !== false || !Array.isArray(r2.conflictTracks) || r2.conflictTracks.length !== 2 ||
          ![2, 3].every(id => r2.conflictTracks.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Missed AV phase conflict: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Clinical Multi-Dose Earliest & Latest Administration Window Planner (`clinical-multidose-protocol-planner`)
  // ---------------------------------------------------------------------------
  {
    id: 'clinical-multidose-protocol-planner',
    fnName: 'planClinicalDoseTimestamps',
    spec: [
      'Implement `planClinicalDoseTimestamps(numDoses, horizonHours, protocolRules)` in JavaScript (`1 <= numDoses <= 150`, `horizonHours > 0`).',
      'Dose `0` is administered at hospital admission (`doseHour[0] === 0`), and every dose `i` (`0 .. numDoses - 1`) obeys `0 <= doseHour[i] <= horizonHours` along with every rule in `protocolRules`:',
      '- `{ kind: "INTERVAL", priorDose, nextDose, minGapHours, maxWindowHours }`: requires `minGapHours <= doseHour[nextDose] - doseHour[priorDose] <= maxWindowHours`.',
      '- `{ kind: "CO_ADMIN", doseA, doseB, offsetHours }`: requires `doseHour[doseB] - doseHour[doseA] === offsetHours`.',
      '- `{ kind: "CLINIC_HOURS", dose, openHour, closeHour }`: requires `openHour <= doseHour[dose] <= closeHour`.',
      'Compute **both** the componentwise earliest valid schedule `earliestHours[i]` and the componentwise latest valid schedule `latestHours[i]` across all globally feasible protocol schedules:',
      '- If feasible, return `{ feasible: true, earliestHours: number[], latestHours: number[], conflictingDoses: null }`.',
      '- If infeasible, return `{ feasible: false, earliestHours: null, latestHours: null, conflictingDoses: number[] }` naming distinct dose indices participating in a contradictory cycle.',
    ].join('\n'),
    oracleCode: `function planClinicalDoseTimestamps(numDoses, horizonHours, protocolRules) {
  const edges = [];
  for (let i = 1; i < numDoses; i++) {
    edges.push([0, i, horizonHours]);
    edges.push([i, 0, 0]);
  }
  for (const r of protocolRules) {
    if (r.kind === 'INTERVAL') {
      edges.push([r.priorDose, r.nextDose, r.maxWindowHours]);
      edges.push([r.nextDose, r.priorDose, -r.minGapHours]);
    } else if (r.kind === 'CO_ADMIN') {
      edges.push([r.doseA, r.doseB, r.offsetHours]);
      edges.push([r.doseB, r.doseA, -r.offsetHours]);
    } else if (r.kind === 'CLINIC_HOURS') {
      edges.push([0, r.dose, r.closeHour]);
      edges.push([r.dose, 0, -r.openHour]);
    }
  }

  const pot = new Float64Array(numDoses);
  const pred = new Int32Array(numDoses).fill(-1);
  let last = -1;
  for (let s = 0; s < numDoses; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < numDoses; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      cyc.push(cur);
      cur = pred[cur];
    }
    return { feasible: false, earliestHours: null, latestHours: null, conflictingDoses: cyc };
  }

  const dLatest = new Float64Array(numDoses).fill(Infinity);
  const dRev = new Float64Array(numDoses).fill(Infinity);
  dLatest[0] = 0;
  dRev[0] = 0;

  for (let s = 0; s < numDoses - 1; s++) {
    let ch = false;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (dLatest[u] + w < dLatest[v] - 1e-10) { dLatest[v] = dLatest[u] + w; ch = true; }
      if (dRev[v] + w < dRev[u] - 1e-10) { dRev[u] = dRev[v] + w; ch = true; }
    }
    if (!ch) break;
  }

  const earliestHours = new Array(numDoses);
  const latestHours = new Array(numDoses);
  for (let i = 0; i < numDoses; i++) {
    earliestHours[i] = Math.abs(dRev[i]) < 1e-11 ? 0 : -dRev[i];
    latestHours[i] = Math.abs(dLatest[i]) < 1e-11 ? 0 : dLatest[i];
  }
  return { feasible: true, earliestHours, latestHours, conflictingDoses: null };
}`,
    naiveCode: `function planClinicalDoseTimestamps(numDoses, horizonHours, protocolRules) {
  const e = new Array(numDoses).fill(0);
  const l = new Array(numDoses).fill(horizonHours);
  l[0] = 0;
  for (const r of protocolRules) {
    if (r.kind === 'INTERVAL') {
      e[r.nextDose] = Math.max(e[r.nextDose], e[r.priorDose] + r.minGapHours);
      l[r.nextDose] = Math.min(l[r.nextDose], l[r.priorDose] + r.maxWindowHours);
    }
  }
  return { feasible: true, earliestHours: e, latestHours: l, conflictingDoses: null };
}`,
    verifierSource: `((planClinicalDoseTimestamps) => {
      // Dose 0 = 0; 0->1 in [6, 12]; 1->2 in [8, 12]; Dose 2 CLINIC_HOURS [20, 22]; CO_ADMIN 2->3 = +2; Dose 4 free [0, 48].
      // Since d2 in [20, 22] and d2 - d1 <= 12 => d1 >= 20 - 12 = 8! And d2 - d1 >= 8 => d1 <= 22 - 8 = 14, clamped by d1 <= 12 => d1 in [8, 12]!
      // d3 = d2 + 2 => [22, 24]!
      const rules1 = [
        { kind: 'INTERVAL', priorDose: 0, nextDose: 1, minGapHours: 6, maxWindowHours: 12 },
        { kind: 'INTERVAL', priorDose: 1, nextDose: 2, minGapHours: 8, maxWindowHours: 12 },
        { kind: 'CLINIC_HOURS', dose: 2, openHour: 20, closeHour: 22 },
        { kind: 'CO_ADMIN', doseA: 2, doseB: 3, offsetHours: 2 },
      ];
      const r1 = planClinicalDoseTimestamps(5, 48, rules1);
      if (!r1 || r1.feasible !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Clinical protocol rejected: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.latestHours) || r1.latestHours.length !== 5 || ![...r1.latestHours].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 5 finite values in latestHours');
      }
      if (!Array.isArray(r1.earliestHours) || r1.earliestHours.length !== 5 || ![...r1.earliestHours].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 5 finite values in earliestHours');
      }
      const expE = [0, 8, 20, 22, 0];
      const expL = [0, 12, 22, 24, 48];
      for (let i = 0; i < 5; i++) {
        if (Math.abs(r1.earliestHours[i] - expE[i]) > 1e-6 || Math.abs(r1.latestHours[i] - expL[i]) > 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Wrong clinical bounds: ' + JSON.stringify(r1));
        }
      }

      // Contradictory booster loop among {2, 3, 4}:
      const rules2 = [
        { kind: 'INTERVAL', priorDose: 2, nextDose: 3, minGapHours: 12, maxWindowHours: 24 },
        { kind: 'INTERVAL', priorDose: 3, nextDose: 4, minGapHours: 12, maxWindowHours: 24 },
        { kind: 'INTERVAL', priorDose: 2, nextDose: 4, minGapHours: 4, maxWindowHours: 18 },
      ];
      const r2 = planClinicalDoseTimestamps(5, 72, rules2);
      if (!r2 || r2.feasible !== false || !Array.isArray(r2.conflictingDoses) || r2.conflictingDoses.length !== 3 ||
          ![2, 3, 4].every(id => r2.conflictingDoses.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Missed clinical loop conflict: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Cold-Chain Curing & Max-Exposure Stage Planner (`coldchain-curing-and-dwell-planner`)
  // ---------------------------------------------------------------------------
  {
    id: 'coldchain-curing-and-dwell-planner',
    fnName: 'solveColdChainStageSchedule',
    spec: [
      'Implement `solveColdChainStageSchedule(numStages, stageRules)` in JavaScript for biologics cold-chain & curing stage orchestration (`1 <= numStages <= 180`).',
      'Assign each stage `i` (`0 .. numStages - 1`) a non-negative timestamp `stageTimesMin[i] >= 0` minimizing every `stageTimesMin[i]` simultaneously (earliest non-negative schedule) subject to:',
      '- `{ kind: "DWELL", upstream, downstream, minCureMin, maxExposureMin }`: requires `minCureMin <= stageTimesMin[downstream] - stageTimesMin[upstream] <= maxExposureMin`.',
      '- `{ kind: "TANDEM", stageA, stageB, tandemDeltaMin }`: requires `stageTimesMin[stageB] - stageTimesMin[stageA] === tandemDeltaMin`.',
      '- `{ kind: "CHAMBER_WINDOW", stage, floorMin, ceilingMin }`: requires `floorMin <= stageTimesMin[stage] <= ceilingMin` (`0 <= floorMin <= ceilingMin`).',
      'Return `{ feasible: true, stageTimesMin: number[], totalStageMinutesSum: number, bottleneckCycle: null }` if feasible, or `{ feasible: false, stageTimesMin: null, totalStageMinutesSum: null, bottleneckCycle: number[] }` naming distinct stage indices on a contradictory cycle.',
    ].join('\n'),
    oracleCode: `function solveColdChainStageSchedule(numStages, stageRules) {
  const REF = numStages;
  const V = numStages + 1;
  const edges = [];
  for (let i = 0; i < numStages; i++) edges.push([i, REF, 0]);

  for (const r of stageRules) {
    if (r.kind === 'DWELL') {
      edges.push([r.upstream, r.downstream, r.maxExposureMin]);
      edges.push([r.downstream, r.upstream, -r.minCureMin]);
    } else if (r.kind === 'TANDEM') {
      edges.push([r.stageA, r.stageB, r.tandemDeltaMin]);
      edges.push([r.stageB, r.stageA, -r.tandemDeltaMin]);
    } else if (r.kind === 'CHAMBER_WINDOW') {
      edges.push([REF, r.stage, r.ceilingMin]);
      edges.push([r.stage, REF, -r.floorMin]);
    }
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { feasible: false, stageTimesMin: null, totalStageMinutesSum: null, bottleneckCycle: cyc };
  }

  const dRev = new Float64Array(V).fill(Infinity);
  dRev[REF] = 0;
  for (let s = 0; s < V - 1; s++) {
    let ch = false;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (dRev[v] + w < dRev[u] - 1e-10) { dRev[u] = dRev[v] + w; ch = true; }
    }
    if (!ch) break;
  }

  const stageTimesMin = new Array(numStages);
  let sum = 0;
  for (let i = 0; i < numStages; i++) {
    const v = Math.abs(dRev[i]) < 1e-11 ? 0 : -dRev[i];
    stageTimesMin[i] = v;
    sum += v;
  }
  return { feasible: true, stageTimesMin, totalStageMinutesSum: sum, bottleneckCycle: null };
}`,
    naiveCode: `function solveColdChainStageSchedule(numStages, stageRules) {
  const vis = new Set();
  for (const r of stageRules) {
    if (r.kind === 'DWELL' && vis.has(r.downstream)) {
      return { feasible: false, stageTimesMin: null, totalStageMinutesSum: null, bottleneckCycle: [r.upstream, r.downstream] };
    }
    if (r.kind === 'DWELL') vis.add(r.upstream);
  }
  return { feasible: true, stageTimesMin: new Array(numStages).fill(0), totalStageMinutesSum: 0, bottleneckCycle: null };
}`,
    verifierSource: `((solveColdChainStageSchedule) => {
      // Stage 2 chamber opens at 100; maxExposure 1->2 is 30 => stage 1 >= 70; maxExposure 0->1 is 25 => stage 0 >= 45!
      // Tandem packaging line {3, 4}: stage 4 - stage 3 === -15 => stage 4 = 0, stage 3 = 15!
      const rules1 = [
        { kind: 'DWELL', upstream: 0, downstream: 1, minCureMin: 15, maxExposureMin: 25 },
        { kind: 'DWELL', upstream: 1, downstream: 2, minCureMin: 20, maxExposureMin: 30 },
        { kind: 'CHAMBER_WINDOW', stage: 2, floorMin: 100, ceilingMin: 140 },
        { kind: 'TANDEM', stageA: 3, stageB: 4, tandemDeltaMin: -15 },
      ];
      const r1 = solveColdChainStageSchedule(5, rules1);
      if (!r1 || r1.feasible !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Cold-chain rejected: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.stageTimesMin) || r1.stageTimesMin.length !== 5 || ![...r1.stageTimesMin].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 5 finite values in stageTimesMin');
      }
      const exp = [45, 70, 100, 15, 0];
      for (let i = 0; i < 5; i++) {
        if (Math.abs(r1.stageTimesMin[i] - exp[i]) > 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Expected ' + JSON.stringify(exp) + ', got ' + JSON.stringify(r1.stageTimesMin));
        }
      }
      if (!Number.isFinite(r1.totalStageMinutesSum) || Math.abs(r1.totalStageMinutesSum - 230) > 1e-6) {
        throw new Error('[InequalityOrOptimumViolation] Wrong sum: ' + r1.totalStageMinutesSum);
      }

      // Contradictory chamber ceiling vs curing chain on {1, 2}:
      const rules2 = [
        { kind: 'CHAMBER_WINDOW', stage: 1, floorMin: 50, ceilingMin: 80 },
        { kind: 'DWELL', upstream: 1, downstream: 2, minCureMin: 40, maxExposureMin: 60 },
        { kind: 'CHAMBER_WINDOW', stage: 2, floorMin: 60, ceilingMin: 85 },
      ];
      const r2 = solveColdChainStageSchedule(3, rules2);
      if (!r2 || r2.feasible !== false || !Array.isArray(r2.bottleneckCycle) || r2.bottleneckCycle.length !== 2 ||
          ![1, 2].every(id => r2.bottleneckCycle.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Wrong bottleneckCycle: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Distributed MVCC Commit-Timestamp & Bounded-Staleness Assigner (`mvcc-commit-timestamp-staleness-assigner`)
  // ---------------------------------------------------------------------------
  {
    id: 'mvcc-commit-timestamp-staleness-assigner',
    fnName: 'assignMvccCommitTimestamps',
    spec: [
      'Implement `assignMvccCommitTimestamps(numTxns, causalRules)` in JavaScript for a distributed database MVCC commit-timestamp coordinator (`1 <= numTxns <= 200`).',
      'Assign each transaction `i` (`0 .. numTxns - 1`) a non-negative logical commit timestamp `commitTimestamps[i] >= 0` minimizing every `commitTimestamps[i]` simultaneously (earliest non-negative valid assignment) subject to:',
      '- `{ kind: "READ_FROM", writerTx, readerTx, minStep }`: requires `commitTimestamps[readerTx] - commitTimestamps[writerTx] >= minStep` (`minStep >= 0`).',
      '- `{ kind: "BOUNDED_STALENESS", staleReaderTx, overwriteTx, maxStaleness }`: requires `commitTimestamps[overwriteTx] - commitTimestamps[staleReaderTx] <= maxStaleness` (`maxStaleness` signed finite number; anti-dependency + staleness SLA!).',
      '- `{ kind: "TWO_PHASE_COHORT", txA, txB, syncOffset }`: requires `commitTimestamps[txB] - commitTimestamps[txA] === syncOffset`.',
      '- `{ kind: "HLC_WINDOW", tx, minWallTs, maxWallTs }`: requires `minWallTs <= commitTimestamps[tx] <= maxWallTs` (`0 <= minWallTs <= maxWallTs`).',
      'Return `{ serializable: true, commitTimestamps: number[], cycleTxns: null }` if satisfiable, or `{ serializable: false, commitTimestamps: null, cycleTxns: number[] }` naming distinct transaction IDs in a contradictory causal/staleness cycle.',
    ].join('\n'),
    oracleCode: `function assignMvccCommitTimestamps(numTxns, causalRules) {
  const REF = numTxns;
  const V = numTxns + 1;
  const edges = [];
  for (let i = 0; i < numTxns; i++) edges.push([i, REF, 0]);

  for (const r of causalRules) {
    if (r.kind === 'READ_FROM') {
      edges.push([r.readerTx, r.writerTx, -r.minStep]);
    } else if (r.kind === 'BOUNDED_STALENESS') {
      edges.push([r.staleReaderTx, r.overwriteTx, r.maxStaleness]);
    } else if (r.kind === 'TWO_PHASE_COHORT') {
      edges.push([r.txA, r.txB, r.syncOffset]);
      edges.push([r.txB, r.txA, -r.syncOffset]);
    } else if (r.kind === 'HLC_WINDOW') {
      edges.push([REF, r.tx, r.maxWallTs]);
      edges.push([r.tx, REF, -r.minWallTs]);
    }
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { serializable: false, commitTimestamps: null, cycleTxns: cyc };
  }

  const dRev = new Float64Array(V).fill(Infinity);
  dRev[REF] = 0;
  for (let s = 0; s < V - 1; s++) {
    let ch = false;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (dRev[v] + w < dRev[u] - 1e-10) { dRev[u] = dRev[v] + w; ch = true; }
    }
    if (!ch) break;
  }

  const commitTimestamps = new Array(numTxns);
  for (let i = 0; i < numTxns; i++) commitTimestamps[i] = Math.abs(dRev[i]) < 1e-11 ? 0 : -dRev[i];
  return { serializable: true, commitTimestamps, cycleTxns: null };
}`,
    naiveCode: `function assignMvccCommitTimestamps(numTxns, causalRules) {
  const indeg = new Array(numTxns).fill(0);
  for (const r of causalRules) {
    if (r.kind === 'READ_FROM') indeg[r.readerTx]++;
    if (r.kind === 'BOUNDED_STALENESS') indeg[r.overwriteTx]++;
  }
  if (!indeg.some(x => x === 0)) return { serializable: false, commitTimestamps: null, cycleTxns: [0, 1] };
  return { serializable: true, commitTimestamps: new Array(numTxns).fill(0), cycleTxns: null };
}`,
    verifierSource: `((assignMvccCommitTimestamps) => {
      // Valid bidirectional read-from + bounded-staleness cycle!
      // T1 reads T0 (T1 - T0 >= 5); T2 overwrites after T0 (T2 - T0 >= 12), AND T1's read of T0 has maxStaleness=10 wrt T2 (T2 - T1 <= 10)!
      // Plus HLC_WINDOW on T2 >= 20 => T2 = 20, T2 - T1 <= 10 => T1 >= 10! T0 = 0! Cohort T3 === T2 => T3 = 20!
      const rules1 = [
        { kind: 'READ_FROM', writerTx: 0, readerTx: 1, minStep: 5 },
        { kind: 'READ_FROM', writerTx: 0, readerTx: 2, minStep: 12 },
        { kind: 'BOUNDED_STALENESS', staleReaderTx: 1, overwriteTx: 2, maxStaleness: 10 },
        { kind: 'HLC_WINDOW', tx: 2, minWallTs: 20, maxWallTs: 50 },
        { kind: 'TWO_PHASE_COHORT', txA: 2, txB: 3, syncOffset: 0 },
      ];
      const r1 = assignMvccCommitTimestamps(4, rules1);
      if (!r1 || r1.serializable !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Valid MVCC staleness schedule rejected: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.commitTimestamps) || r1.commitTimestamps.length !== 4 || ![...r1.commitTimestamps].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 4 finite values in commitTimestamps');
      }
      const exp = [0, 10, 20, 20];
      for (let i = 0; i < 4; i++) {
        if (Math.abs(r1.commitTimestamps[i] - exp[i]) > 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Expected ' + JSON.stringify(exp) + ', got ' + JSON.stringify(r1.commitTimestamps));
        }
      }

      // Disconnected shard {2, 3, 4} unserializable causal+staleness cycle:
      // T3 - T2 >= 10, T4 - T3 >= 10 => T4 - T2 >= 20, but BOUNDED_STALENESS T4 - T2 <= 15!
      const rules2 = [
        { kind: 'READ_FROM', writerTx: 0, readerTx: 1, minStep: 1 },
        { kind: 'READ_FROM', writerTx: 2, readerTx: 3, minStep: 10 },
        { kind: 'READ_FROM', writerTx: 3, readerTx: 4, minStep: 10 },
        { kind: 'BOUNDED_STALENESS', staleReaderTx: 2, overwriteTx: 4, maxStaleness: 15 },
      ];
      const r2 = assignMvccCommitTimestamps(5, rules2);
      if (!r2 || r2.serializable !== false || !Array.isArray(r2.cycleTxns) || r2.cycleTxns.length !== 3 ||
          ![2, 3, 4].every(id => r2.cycleTxns.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Missed MVCC shard cycle: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },
];
