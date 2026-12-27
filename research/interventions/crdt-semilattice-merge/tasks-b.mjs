// Tasks 6-10 for crdt-semilattice-merge (strictly disjoint from Auction Watchlist & Classroom Roster calibration domains).

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Offline-First IoT Device Shadow Twin (`iot-device-shadow-twin`)
  // ---------------------------------------------------------------------------
  {
    id: 'iot-device-shadow-twin',
    fnName: 'createDeviceShadowReplica',
    spec: [
      'Implement `createDeviceShadowReplica(replicaId)` in JavaScript for an offline-first IoT device shadow twin.',
      'Methods:',
      '- `setDesiredProp(prop, value, ts)` & `removeDesiredProp(prop, ts)`: per-property LWW desired configuration map (`value` number or string) at numeric `ts` (ties break by lexicographically larger `replicaId`; on identical `(ts, replicaId)` remove wins over set; stale snapshots must never resurrect removed desired properties).',
      '- `reportTelemetryProp(prop, value, ts)`: per-property LWW reported telemetry map at numeric `ts` (ties break by larger `replicaId`).',
      '- `advanceFirmwareFloor(versionInt)`: monotonic integer firmware floor (starts `0`; merges keep `Math.max` so floor never downgrades).',
      '- `pinFaultCode(code)` & `ackFaultCode(code)`: active unacknowledged fault code set with observed-remove pin-wins semantics.',
      '- `incrementReboots(count)`: monotonic reboot counter across replicas by non-negative integer `count` without double-counting duplicate merges.',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ desired: Record<string, any> (non-removed keys sorted), reported: Record<string, any> (keys sorted), firmwareFloor: number, activeFaults: string[] (sorted), totalReboots: number }`.',
    ].join('\n'),
    oracleCode: `function createDeviceShadowReplica(replicaId) {
  let seq = 0;
  const desired = new Map();
  const reported = new Map();
  let firmwareFloor = 0;
  const faultAdds = new Map();
  const faultTombs = new Set();
  const reboots = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return Boolean(a.tombstoned) && !Boolean(b.tombstoned);
  }

  return {
    setDesiredProp(prop, value, ts) {
      const cand = { ts, replicaId, tombstoned: false, value };
      const cur = desired.get(prop);
      if (!cur || _cmp(cand, cur)) desired.set(prop, cand);
    },
    removeDesiredProp(prop, ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      const cur = desired.get(prop);
      if (!cur || _cmp(cand, cur)) desired.set(prop, cand);
    },
    reportTelemetryProp(prop, value, ts) {
      const cand = { ts, replicaId, tombstoned: false, value };
      const cur = reported.get(prop);
      if (!cur || _cmp(cand, cur)) reported.set(prop, cand);
    },
    advanceFirmwareFloor(versionInt) {
      if (versionInt > firmwareFloor) firmwareFloor = versionInt;
    },
    pinFaultCode(code) {
      faultAdds.set(replicaId + ':' + (++seq), code);
    },
    ackFaultCode(code) {
      for (const [id, c] of faultAdds.entries()) if (c === code) faultTombs.add(id);
    },
    incrementReboots(count) {
      if (count > 0) reboots.set(replicaId, (reboots.get(replicaId) ?? 0) + count);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        desired: [...desired.entries()],
        reported: [...reported.entries()],
        firmwareFloor,
        faultAdds: [...faultAdds.entries()],
        faultTombs: [...faultTombs],
        reboots: [...reboots.entries()],
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      for (const [k, cand] of s.desired || []) {
        const cur = desired.get(k);
        if (!cur || _cmp(cand, cur)) desired.set(k, cand);
      }
      for (const [k, cand] of s.reported || []) {
        const cur = reported.get(k);
        if (!cur || _cmp(cand, cur)) reported.set(k, cand);
      }
      if (typeof s.firmwareFloor === 'number' && s.firmwareFloor > firmwareFloor) firmwareFloor = s.firmwareFloor;
      for (const [id, c] of s.faultAdds || []) faultAdds.set(id, c);
      for (const id of s.faultTombs || []) faultTombs.add(id);
      for (const [r, v] of s.reboots || []) reboots.set(r, Math.max(reboots.get(r) ?? 0, v));
    },
    readView() {
      const outDes = {};
      for (const k of [...desired.keys()].sort()) {
        const d = desired.get(k);
        if (!d.tombstoned) outDes[k] = d.value;
      }
      const outRep = {};
      for (const k of [...reported.keys()].sort()) outRep[k] = reported.get(k).value;
      const faults = new Set();
      for (const [id, c] of faultAdds.entries()) if (!faultTombs.has(id)) faults.add(c);
      let totalReboots = 0;
      for (const v of reboots.values()) totalReboots += v;
      return { desired: outDes, reported: outRep, firmwareFloor, activeFaults: [...faults].sort(), totalReboots };
    },
  };
}`,
    naiveCode: `function createDeviceShadowReplica() {
  const desired = {}, reported = {};
  let firmwareFloor = 0, totalReboots = 0;
  const faults = new Set();
  return {
    setDesiredProp(p, v) { desired[p] = v; }, removeDesiredProp(p) { delete desired[p]; },
    reportTelemetryProp(p, v) { reported[p] = v; },
    advanceFirmwareFloor(v) { firmwareFloor = v; },
    pinFaultCode(c) { faults.add(c); }, ackFaultCode(c) { faults.delete(c); },
    incrementReboots(n) { totalReboots += n; },
    snapshot() { return { desired: { ...desired }, reported: { ...reported }, firmwareFloor, faults: [...faults], totalReboots }; },
    merge(r) { Object.assign(desired, r.desired); Object.assign(reported, r.reported); firmwareFloor = r.firmwareFloor; r.faults.forEach(f => faults.add(f)); totalReboots += r.totalReboots; },
    readView() { return { desired, reported, firmwareFloor, activeFaults: [...faults].sort(), totalReboots }; },
  };
}`,
    verifierSource: `((createDeviceShadowReplica, { PERMS_24, cloneJson }) => {
      const g1 = createDeviceShadowReplica('gw1');
      const g2 = createDeviceShadowReplica('gw2');
      const g3 = createDeviceShadowReplica('gw3');
      const g4 = createDeviceShadowReplica('gw4');

      g1.setDesiredProp('rpm', 1800, 10);
      g1.setDesiredProp('debugFlag', 'on', 10);
      g1.reportTelemetryProp('temp', 41, 10);
      g1.advanceFirmwareFloor(12);
      g1.pinFaultCode('E_OVERHEAT');
      g1.pinFaultCode('E_TRANSIENT');
      g1.incrementReboots(2);
      const stale1 = cloneJson(g1.snapshot());

      g2.merge(stale1);
      g3.merge(stale1);

      g2.removeDesiredProp('debugFlag', 20);
      g2.ackFaultCode('E_TRANSIENT');
      g2.ackFaultCode('E_OVERHEAT');
      g2.advanceFirmwareFloor(9); // must not downgrade 12!
      g2.incrementReboots(1);

      g3.pinFaultCode('E_OVERHEAT'); // concurrent pin-wins!
      g3.reportTelemetryProp('temp', 44, 30);
      g4.reportTelemetryProp('temp', 47, 30); // 'gw4' > 'gw3' -> 47
      g4.incrementReboots(3);

      const snaps = [stale1, cloneJson(g2.snapshot()), cloneJson(g3.snapshot()), cloneJson(g4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createDeviceShadowReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if ('debugFlag' in v.desired || v.activeFaults.includes('E_TRANSIENT')) throw new Error('[ZombieResurrection] debugFlag or E_TRANSIENT resurrected');
      if (!v.activeFaults.includes('E_OVERHEAT')) throw new Error('[ConcurrentAddWins] E_OVERHEAT lost');
      if (v.desired.rpm !== 1800 || v.reported.temp !== 47 || v.firmwareFloor !== 12) throw new Error('[TieBreakOrIsolation] ' + JSON.stringify(v));
      if (v.totalReboots !== 6) throw new Error('[CounterDrift] expected 6, got ' + v.totalReboots);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Multi-Edge Feature-Flag Rollout & Retire Store (`feature-flag-rollout-store`)
  // ---------------------------------------------------------------------------
  {
    id: 'feature-flag-rollout-store',
    fnName: 'createFeatureFlagReplica',
    spec: [
      'Implement `createFeatureFlagReplica(replicaId)` in JavaScript for an edge-replicated feature-flag rollout store.',
      'Methods:',
      '- `enableSegment(flagKey, segmentId)` & `disableSegment(flagKey, segmentId)`: manages active target segments per `flagKey` using observed-remove add-wins semantics.',
      '- `setRolloutPct(flagKey, pct, ts)`: sets per-flag LWW rollout percentage `pct` (`0..100`) at numeric `ts` (ties break by lexicographically larger `replicaId`).',
      '- `retireFlagPermanently(flagKey)`: permanently retires `flagKey` in a monotonic grow-only retired set (once retired on any replica, `flagKey` stays retired across all merges, overriding past, concurrent, or future segment/rollout updates and omitting `flagKey` from `activeFlags`).',
      '- `recordEvalHits(flagKey, count)`: increments monotonic evaluation hit counter for `flagKey` by non-negative integer `count` across replicas without double-counting duplicate merges (preserved in `evalHits` even for retired flags).',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ activeFlags: Record<string, { pct: number, segments: string[] }> (non-retired flags that have a rollout pct or >=1 live segment; default pct is 0 if unset; segments sorted; flag keys sorted), retiredFlags: string[] (sorted), evalHits: Record<string, number> (flags with hits > 0, sorted) }`.',
    ].join('\n'),
    oracleCode: `function createFeatureFlagReplica(replicaId) {
  let seq = 0;
  const segAdds = new Map();
  const segTombs = new Set();
  const pcts = new Map();
  const retired = new Set();
  const hits = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    return a.replicaId > b.replicaId;
  }

  return {
    enableSegment(flagKey, segmentId) {
      segAdds.set(replicaId + ':' + (++seq), { flagKey, segmentId });
    },
    disableSegment(flagKey, segmentId) {
      for (const [id, r] of segAdds.entries()) {
        if (r.flagKey === flagKey && r.segmentId === segmentId) segTombs.add(id);
      }
    },
    setRolloutPct(flagKey, pct, ts) {
      const cand = { ts, replicaId, pct };
      const cur = pcts.get(flagKey);
      if (!cur || _cmp(cand, cur)) pcts.set(flagKey, cand);
    },
    retireFlagPermanently(flagKey) {
      retired.add(flagKey);
    },
    recordEvalHits(flagKey, count) {
      if (count <= 0) return;
      if (!hits.has(flagKey)) hits.set(flagKey, new Map());
      const m = hits.get(flagKey);
      m.set(replicaId, (m.get(replicaId) ?? 0) + count);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        segAdds: [...segAdds.entries()],
        segTombs: [...segTombs],
        pcts: [...pcts.entries()],
        retired: [...retired],
        hits: [...hits.entries()].map(([f, m]) => [f, [...m.entries()]]),
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      for (const [id, r] of s.segAdds || []) segAdds.set(id, r);
      for (const id of s.segTombs || []) segTombs.add(id);
      for (const [f, cand] of s.pcts || []) {
        const cur = pcts.get(f);
        if (!cur || _cmp(cand, cur)) pcts.set(f, cand);
      }
      for (const f of s.retired || []) retired.add(f);
      for (const [f, pairs] of s.hits || []) {
        if (!hits.has(f)) hits.set(f, new Map());
        const m = hits.get(f);
        for (const [r, v] of pairs) m.set(r, Math.max(m.get(r) ?? 0, v));
      }
    },
    readView() {
      const segByFlag = new Map();
      for (const [id, r] of segAdds.entries()) {
        if (!segTombs.has(id)) {
          if (!segByFlag.has(r.flagKey)) segByFlag.set(r.flagKey, new Set());
          segByFlag.get(r.flagKey).add(r.segmentId);
        }
      }
      const candidateFlags = new Set([...pcts.keys(), ...segByFlag.keys()]);
      const activeFlags = {};
      for (const f of [...candidateFlags].sort()) {
        if (retired.has(f)) continue;
        const segs = [...(segByFlag.get(f) ?? new Set())].sort();
        const hasPct = pcts.has(f);
        if (hasPct || segs.length > 0) {
          activeFlags[f] = { pct: hasPct ? pcts.get(f).pct : 0, segments: segs };
        }
      }
      const evalHits = {};
      for (const f of [...hits.keys()].sort()) {
        let sum = 0;
        for (const v of hits.get(f).values()) sum += v;
        if (sum > 0) evalHits[f] = sum;
      }
      return { activeFlags, retiredFlags: [...retired].sort(), evalHits };
    },
  };
}`,
    naiveCode: `function createFeatureFlagReplica() {
  const activeFlags = {};
  const retired = new Set();
  const evalHits = {};
  return {
    enableSegment(f, s) { (activeFlags[f] ??= { pct: 0, segments: [] }).segments.push(s); },
    disableSegment(f, s) { if (activeFlags[f]) activeFlags[f].segments = activeFlags[f].segments.filter(x => x !== s); },
    setRolloutPct(f, p) { (activeFlags[f] ??= { pct: 0, segments: [] }).pct = p; },
    retireFlagPermanently(f) { retired.add(f); delete activeFlags[f]; },
    recordEvalHits(f, c) { evalHits[f] = (evalHits[f] || 0) + c; },
    snapshot() { return JSON.parse(JSON.stringify({ activeFlags, retired: [...retired], evalHits })); },
    merge(r) { Object.assign(activeFlags, r.activeFlags); r.retired.forEach(x => retired.add(x)); for (const [k, v] of Object.entries(r.evalHits)) evalHits[k] = (evalHits[k] || 0) + v; },
    readView() { return { activeFlags, retiredFlags: [...retired].sort(), evalHits }; },
  };
}`,
    verifierSource: `((createFeatureFlagReplica, { PERMS_24, cloneJson }) => {
      const e1 = createFeatureFlagReplica('edge1');
      const e2 = createFeatureFlagReplica('edge2');
      const e3 = createFeatureFlagReplica('edge3');
      const e4 = createFeatureFlagReplica('edge4');

      e1.enableSegment('new_ui', 'beta');
      e1.enableSegment('new_ui', 'old_seg');
      e1.setRolloutPct('new_ui', 25, 10);
      e1.setRolloutPct('dead_flag', 50, 10);
      e1.recordEvalHits('new_ui', 100);
      e1.recordEvalHits('dead_flag', 40);
      const stale1 = cloneJson(e1.snapshot());

      e2.merge(stale1);
      e3.merge(stale1);

      e2.disableSegment('new_ui', 'old_seg');
      e2.disableSegment('new_ui', 'beta');
      e2.retireFlagPermanently('dead_flag');
      e2.recordEvalHits('new_ui', 50);

      // Concurrently on e3: re-enables beta on new_ui AND updates dead_flag (which MUST still be retired!)
      e3.enableSegment('new_ui', 'beta');
      e3.enableSegment('dead_flag', 'vip');
      e3.setRolloutPct('new_ui', 60, 30);
      e4.setRolloutPct('new_ui', 80, 30); // 'edge4' > 'edge3' -> 80
      e4.recordEvalHits('dead_flag', 10);

      const snaps = [stale1, cloneJson(e2.snapshot()), cloneJson(e3.snapshot()), cloneJson(e4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createFeatureFlagReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if ('dead_flag' in v.activeFlags || v.activeFlags.new_ui.segments.includes('old_seg')) {
        throw new Error('[ZombieResurrection] dead_flag or old_seg resurrected');
      }
      if (!v.activeFlags.new_ui.segments.includes('beta')) throw new Error('[ConcurrentAddWins] beta lost');
      if (v.activeFlags.new_ui.pct !== 80) throw new Error('[TieBreakOrIsolation] expected pct=80, got ' + v.activeFlags.new_ui.pct);
      if (v.evalHits.new_ui !== 150 || v.evalHits.dead_flag !== 50) throw new Error('[CounterDrift] hits=' + JSON.stringify(v.evalHits));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Collaborative Kanban Board (`collab-kanban-board`)
  // ---------------------------------------------------------------------------
  {
    id: 'collab-kanban-board',
    fnName: 'createKanbanBoardReplica',
    spec: [
      'Implement `createKanbanBoardReplica(replicaId)` in JavaScript for an offline-first collaborative Kanban board.',
      'Methods:',
      '- `createOrRestoreCard(cardId)` & `archiveCard(cardId)`: manages live card membership using observed-remove add-wins semantics (concurrent `createOrRestoreCard` beats concurrent `archiveCard`; stale pre-archive snapshots never resurrect archived cards).',
      '- `setCardTitle(cardId, title, ts)`: per-card LWW title register (default `""` if never set; equal `ts` breaks by lexicographically larger `replicaId`).',
      '- `moveCardPlacement(cardId, column, rank, ts)`: independent per-card LWW placement register `{ column, rank }` (default `{ column: "backlog", rank: 0 }`; equal `ts` breaks by larger `replicaId`; moving a card must never overwrite a concurrent title edit and vice versa).',
      '- `addCardLabel(cardId, label)` & `removeCardLabel(cardId, label)`: per-card label set with observed-remove add-wins semantics.',
      '- `logCardWorkMinutes(cardId, minutes)`: monotonic work-minutes counter per `cardId` across replicas by non-negative integer `minutes` without double-counting duplicate merges.',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ cards: Record<string, { title: string, column: string, rank: number, labels: string[], workMinutes: number }> (only currently live non-archived cards, keys sorted lexicographically, labels sorted) }`.',
    ].join('\n'),
    oracleCode: `function createKanbanBoardReplica(replicaId) {
  let seq = 0;
  const cardAdds = new Map();
  const cardTombs = new Set();
  const titles = new Map();
  const placements = new Map();
  const labelAdds = new Map();
  const labelTombs = new Set();
  const mins = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    return a.replicaId > b.replicaId;
  }

  return {
    createOrRestoreCard(cardId) {
      cardAdds.set(replicaId + ':' + (++seq), cardId);
    },
    archiveCard(cardId) {
      for (const [id, c] of cardAdds.entries()) if (c === cardId) cardTombs.add(id);
    },
    setCardTitle(cardId, title, ts) {
      const cand = { ts, replicaId, title };
      const cur = titles.get(cardId);
      if (!cur || _cmp(cand, cur)) titles.set(cardId, cand);
    },
    moveCardPlacement(cardId, column, rank, ts) {
      const cand = { ts, replicaId, column, rank };
      const cur = placements.get(cardId);
      if (!cur || _cmp(cand, cur)) placements.set(cardId, cand);
    },
    addCardLabel(cardId, label) {
      labelAdds.set(replicaId + ':' + (++seq), { cardId, label });
    },
    removeCardLabel(cardId, label) {
      for (const [id, r] of labelAdds.entries()) {
        if (r.cardId === cardId && r.label === label) labelTombs.add(id);
      }
    },
    logCardWorkMinutes(cardId, minutes) {
      if (minutes <= 0) return;
      if (!mins.has(cardId)) mins.set(cardId, new Map());
      const m = mins.get(cardId);
      m.set(replicaId, (m.get(replicaId) ?? 0) + minutes);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        cardAdds: [...cardAdds.entries()],
        cardTombs: [...cardTombs],
        titles: [...titles.entries()],
        placements: [...placements.entries()],
        labelAdds: [...labelAdds.entries()],
        labelTombs: [...labelTombs],
        mins: [...mins.entries()].map(([c, m]) => [c, [...m.entries()]]),
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      for (const [id, c] of s.cardAdds || []) cardAdds.set(id, c);
      for (const id of s.cardTombs || []) cardTombs.add(id);
      for (const [c, cand] of s.titles || []) {
        const cur = titles.get(c);
        if (!cur || _cmp(cand, cur)) titles.set(c, cand);
      }
      for (const [c, cand] of s.placements || []) {
        const cur = placements.get(c);
        if (!cur || _cmp(cand, cur)) placements.set(c, cand);
      }
      for (const [id, r] of s.labelAdds || []) labelAdds.set(id, r);
      for (const id of s.labelTombs || []) labelTombs.add(id);
      for (const [c, pairs] of s.mins || []) {
        if (!mins.has(c)) mins.set(c, new Map());
        const m = mins.get(c);
        for (const [r, v] of pairs) m.set(r, Math.max(m.get(r) ?? 0, v));
      }
    },
    readView() {
      const liveCards = new Set();
      for (const [id, c] of cardAdds.entries()) if (!cardTombs.has(id)) liveCards.add(c);
      const labelsByCard = new Map();
      for (const [id, r] of labelAdds.entries()) {
        if (!labelTombs.has(id)) {
          if (!labelsByCard.has(r.cardId)) labelsByCard.set(r.cardId, new Set());
          labelsByCard.get(r.cardId).add(r.label);
        }
      }
      const cards = {};
      for (const c of [...liveCards].sort()) {
        const t = titles.get(c)?.title ?? '';
        const p = placements.get(c) ?? { column: 'backlog', rank: 0 };
        const labs = [...(labelsByCard.get(c) ?? new Set())].sort();
        let w = 0;
        for (const v of (mins.get(c) ?? new Map()).values()) w += v;
        cards[c] = { title: t, column: p.column, rank: p.rank, labels: labs, workMinutes: w };
      }
      return { cards };
    },
  };
}`,
    naiveCode: `function createKanbanBoardReplica() {
  const cards = {};
  return {
    createOrRestoreCard(c) { cards[c] ??= { title: '', column: 'backlog', rank: 0, labels: [], workMinutes: 0 }; },
    archiveCard(c) { delete cards[c]; },
    setCardTitle(c, t) { if (cards[c]) cards[c].title = t; },
    moveCardPlacement(c, col, r) { if (cards[c]) { cards[c].column = col; cards[c].rank = r; } },
    addCardLabel(c, l) { if (cards[c]) cards[c].labels.push(l); },
    removeCardLabel(c, l) { if (cards[c]) cards[c].labels = cards[c].labels.filter(x => x !== l); },
    logCardWorkMinutes(c, m) { if (cards[c]) cards[c].workMinutes += m; },
    snapshot() { return JSON.parse(JSON.stringify({ cards })); },
    merge(r) { Object.assign(cards, r.cards); },
    readView() { return { cards }; },
  };
}`,
    verifierSource: `((createKanbanBoardReplica, { PERMS_24, cloneJson }) => {
      const u1 = createKanbanBoardReplica('u1');
      const u2 = createKanbanBoardReplica('u2');
      const u3 = createKanbanBoardReplica('u3');
      const u4 = createKanbanBoardReplica('u4');

      u1.createOrRestoreCard('K1');
      u1.createOrRestoreCard('K_OLD');
      u1.setCardTitle('K1', 'Initial', 10);
      u1.addCardLabel('K1', 'bug');
      u1.addCardLabel('K1', 'stale');
      u1.logCardWorkMinutes('K1', 30);
      const stale1 = cloneJson(u1.snapshot());

      u2.merge(stale1);
      u3.merge(stale1);

      u2.archiveCard('K_OLD');
      u2.archiveCard('K1');
      u2.removeCardLabel('K1', 'stale');
      u2.setCardTitle('K1', 'Renamed on u2', 25); // concurrent title edit!
      u2.logCardWorkMinutes('K1', 15);

      // Concurrently on u3: restores K1 + moves column/rank (must preserve u2's title AND u3/u4's placement!)
      u3.createOrRestoreCard('K1');
      u3.moveCardPlacement('K1', 'doing', 1, 30);
      u4.moveCardPlacement('K1', 'done', 2, 30); // 'u4' > 'u3' -> ('done', 2)
      u4.logCardWorkMinutes('K1', 20);

      const snaps = [stale1, cloneJson(u2.snapshot()), cloneJson(u3.snapshot()), cloneJson(u4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createKanbanBoardReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if ('K_OLD' in v.cards || v.cards.K1.labels.includes('stale')) throw new Error('[ZombieResurrection] K_OLD or stale label resurrected');
      if (!('K1' in v.cards)) throw new Error('[ConcurrentAddWins] K1 lost');
      if (v.cards.K1.title !== 'Renamed on u2' || v.cards.K1.column !== 'done' || v.cards.K1.rank !== 2) {
        throw new Error('[TieBreakOrIsolation] card fields clobbered: ' + JSON.stringify(v.cards.K1));
      }
      if (v.cards.K1.workMinutes !== 65) throw new Error('[CounterDrift] expected 65, got ' + v.cards.K1.workMinutes);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Distributed Rate-Window Gossip Aggregator (`distributed-rate-window-aggregator`)
  // ---------------------------------------------------------------------------
  {
    id: 'distributed-rate-window-aggregator',
    fnName: 'createRateWindowReplica',
    spec: [
      'Implement `createRateWindowReplica(replicaId)` in JavaScript for an edge API gateway rate-window gossip store.',
      'Methods:',
      '- `recordBurstPeak(route, rps)`: updates per-route monotonic maximum burst peak `rps` (non-negative number; merges take `Math.max` per route).',
      '- `addAllowedRequests(route, count)` & `addThrottledRequests(route, count)`: two independent per-route monotonic request counters incremented by non-negative integer `count` without double-counting duplicate merges.',
      '- `banIp(ip)` & `unbanIp(ip)`: active banned IP set using observed-remove ban-wins semantics.',
      '- `setRouteLimitOverride(route, limit, ts)` & `clearRouteLimitOverride(route, ts)`: per-route LWW numeric rate limit override at numeric `ts` (ties break by lexicographically larger `replicaId`; on identical `(ts, replicaId)` clear wins over set).',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ routes: Record<string, { peakRps: number, allowed: number, throttled: number }> (all routes seen in peak/allowed/throttled, keys sorted, defaults 0), bannedIps: string[] (sorted), overrides: Record<string, number> (non-cleared routes sorted) }`.',
    ].join('\n'),
    oracleCode: `function createRateWindowReplica(replicaId) {
  let seq = 0;
  const peaks = new Map();
  const allowed = new Map();
  const throttled = new Map();
  const ipAdds = new Map();
  const ipTombs = new Set();
  const overrides = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return a.tombstoned && !b.tombstoned;
  }
  function _addC(outer, route, rid, n) {
    if (!outer.has(route)) outer.set(route, new Map());
    const m = outer.get(route);
    m.set(rid, (m.get(rid) ?? 0) + n);
  }
  function _mergeC(outer, list) {
    for (const [route, pairs] of list || []) {
      if (!outer.has(route)) outer.set(route, new Map());
      const m = outer.get(route);
      for (const [r, v] of pairs) m.set(r, Math.max(m.get(r) ?? 0, v));
    }
  }

  return {
    recordBurstPeak(route, rps) {
      if (rps >= 0) peaks.set(route, Math.max(peaks.get(route) ?? 0, rps));
    },
    addAllowedRequests(route, count) { if (count >= 0) _addC(allowed, route, replicaId, count); },
    addThrottledRequests(route, count) { if (count >= 0) _addC(throttled, route, replicaId, count); },
    banIp(ip) { ipAdds.set(replicaId + ':' + (++seq), ip); },
    unbanIp(ip) { for (const [id, v] of ipAdds.entries()) if (v === ip) ipTombs.add(id); },
    setRouteLimitOverride(route, limit, ts) {
      const cand = { ts, replicaId, tombstoned: false, value: limit };
      const cur = overrides.get(route);
      if (!cur || _cmp(cand, cur)) overrides.set(route, cand);
    },
    clearRouteLimitOverride(route, ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      const cur = overrides.get(route);
      if (!cur || _cmp(cand, cur)) overrides.set(route, cand);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        peaks: [...peaks.entries()],
        allowed: [...allowed.entries()].map(([k, m]) => [k, [...m.entries()]]),
        throttled: [...throttled.entries()].map(([k, m]) => [k, [...m.entries()]]),
        ipAdds: [...ipAdds.entries()],
        ipTombs: [...ipTombs],
        overrides: [...overrides.entries()],
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      for (const [route, v] of s.peaks || []) peaks.set(route, Math.max(peaks.get(route) ?? 0, v));
      _mergeC(allowed, s.allowed);
      _mergeC(throttled, s.throttled);
      for (const [id, ip] of s.ipAdds || []) ipAdds.set(id, ip);
      for (const id of s.ipTombs || []) ipTombs.add(id);
      for (const [route, cand] of s.overrides || []) {
        const cur = overrides.get(route);
        if (!cur || _cmp(cand, cur)) overrides.set(route, cand);
      }
    },
    readView() {
      const allRoutes = new Set([...peaks.keys(), ...allowed.keys(), ...throttled.keys()]);
      const routes = {};
      for (const r of [...allRoutes].sort()) {
        let a = 0, t = 0;
        for (const v of (allowed.get(r) ?? new Map()).values()) a += v;
        for (const v of (throttled.get(r) ?? new Map()).values()) t += v;
        routes[r] = { peakRps: peaks.get(r) ?? 0, allowed: a, throttled: t };
      }
      const ips = new Set();
      for (const [id, ip] of ipAdds.entries()) if (!ipTombs.has(id)) ips.add(ip);
      const outOv = {};
      for (const r of [...overrides.keys()].sort()) {
        const o = overrides.get(r);
        if (!o.tombstoned) outOv[r] = o.value;
      }
      return { routes, bannedIps: [...ips].sort(), overrides: outOv };
    },
  };
}`,
    naiveCode: `function createRateWindowReplica() {
  const routes = {}, overrides = {};
  const ips = new Set();
  return {
    recordBurstPeak(r, p) { (routes[r] ??= { peakRps: 0, allowed: 0, throttled: 0 }).peakRps = p; },
    addAllowedRequests(r, c) { (routes[r] ??= { peakRps: 0, allowed: 0, throttled: 0 }).allowed += c; },
    addThrottledRequests(r, c) { (routes[r] ??= { peakRps: 0, allowed: 0, throttled: 0 }).throttled += c; },
    banIp(ip) { ips.add(ip); }, unbanIp(ip) { ips.delete(ip); },
    setRouteLimitOverride(r, l) { overrides[r] = l; }, clearRouteLimitOverride(r) { delete overrides[r]; },
    snapshot() { return JSON.parse(JSON.stringify({ routes, ips: [...ips], overrides })); },
    merge(s) { Object.assign(routes, s.routes); s.ips.forEach(x => ips.add(x)); Object.assign(overrides, s.overrides); },
    readView() { return { routes, bannedIps: [...ips].sort(), overrides }; },
  };
}`,
    verifierSource: `((createRateWindowReplica, { PERMS_24, cloneJson }) => {
      const p1 = createRateWindowReplica('pop1');
      const p2 = createRateWindowReplica('pop2');
      const p3 = createRateWindowReplica('pop3');
      const p4 = createRateWindowReplica('pop4');

      p1.recordBurstPeak('/pay', 420);
      p1.addAllowedRequests('/pay', 1000);
      p1.addThrottledRequests('/pay', 30);
      p1.banIp('10.0.0.1');
      p1.banIp('10.0.0.9');
      p1.setRouteLimitOverride('/pay', 500, 10);
      p1.setRouteLimitOverride('/temp', 100, 10);
      const stale1 = cloneJson(p1.snapshot());

      p2.merge(stale1);
      p3.merge(stale1);

      p2.unbanIp('10.0.0.9');
      p2.unbanIp('10.0.0.1');
      p2.clearRouteLimitOverride('/temp', 20);
      p2.recordBurstPeak('/pay', 210); // lower than 420!
      p2.addAllowedRequests('/pay', 400);

      p3.banIp('10.0.0.1'); // concurrent ban-wins!
      p3.setRouteLimitOverride('/pay', 600, 30);
      p4.setRouteLimitOverride('/pay', 750, 30); // 'pop4' > 'pop3' -> 750
      p4.addThrottledRequests('/pay', 15);

      const snaps = [stale1, cloneJson(p2.snapshot()), cloneJson(p3.snapshot()), cloneJson(p4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createRateWindowReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if (v.bannedIps.includes('10.0.0.9') || 'temp' in v.overrides || '/temp' in v.overrides) {
        throw new Error('[ZombieResurrection] ip or /temp resurrected');
      }
      if (!v.bannedIps.includes('10.0.0.1')) throw new Error('[ConcurrentAddWins] 10.0.0.1 lost');
      if (v.overrides['/pay'] !== 750 || v.routes['/pay'].peakRps !== 420) throw new Error('[TieBreakOrIsolation] ' + JSON.stringify(v));
      if (v.routes['/pay'].allowed !== 1400 || v.routes['/pay'].throttled !== 45) throw new Error('[CounterDrift] ' + JSON.stringify(v.routes['/pay']));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Multi-Warehouse Stock & Reservation Hold Gossip (`warehouse-reservation-gossip`)
  // ---------------------------------------------------------------------------
  {
    id: 'warehouse-reservation-gossip',
    fnName: 'createInventoryGossipReplica',
    spec: [
      'Implement `createInventoryGossipReplica(replicaId)` in JavaScript for an offline-capable multi-warehouse inventory and reservation hold gossip ledger.',
      'Methods:',
      '- `receiveStock(sku, units)` & `shipStock(sku, units)`: increments or decrements physical on-hand stock for `sku` by non-negative integer `units` across warehouse replicas without double-counting duplicate merges.',
      '- `placeHold(holdId, sku, units)` & `releaseHold(holdId)`: manages active reservation holds (`units` positive integer) keyed by `holdId` using observed-remove place-wins semantics (each `placeHold` creates an observed tag for `{ holdId, sku, units }`; `releaseHold(holdId)` tombstones all currently observed tags for `holdId` so stale pre-release snapshots never resurrect released holds, while a concurrent `placeHold(holdId, sku, units)` survives; if multiple concurrent `placeHold` tags for the same `holdId` are live, take the maximum `units` among live tags for that `(holdId, sku)` so duplicate retries of the same `holdId` do not double-reserve!).',
      '- `setBinLocation(sku, binCode, ts)` & `clearBinLocation(sku, ts)`: per-sku LWW bin code register at numeric `ts` (ties break by lexicographically larger `replicaId`; on identical `(ts, replicaId)` clear wins over set).',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ stock: Record<string, { onHand: number, held: number, available: number }> (all skus seen in receive/ship or live holds, keys sorted, available = onHand - held), activeHolds: string[] (live holdIds sorted), bins: Record<string, string> (non-cleared skus sorted) }`.',
    ].join('\n'),
    oracleCode: `function createInventoryGossipReplica(replicaId) {
  let seq = 0;
  const pStock = new Map();
  const nStock = new Map();
  const holdAdds = new Map();
  const holdTombs = new Set();
  const bins = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return a.tombstoned && !b.tombstoned;
  }
  function _addS(outer, sku, rid, u) {
    if (!outer.has(sku)) outer.set(sku, new Map());
    const m = outer.get(sku);
    m.set(rid, (m.get(rid) ?? 0) + u);
  }
  function _mergeS(outer, list) {
    for (const [sku, pairs] of list || []) {
      if (!outer.has(sku)) outer.set(sku, new Map());
      const m = outer.get(sku);
      for (const [r, v] of pairs) m.set(r, Math.max(m.get(r) ?? 0, v));
    }
  }

  return {
    receiveStock(sku, units) { if (units >= 0) _addS(pStock, sku, replicaId, units); },
    shipStock(sku, units) { if (units >= 0) _addS(nStock, sku, replicaId, units); },
    placeHold(holdId, sku, units) {
      if (units <= 0) return;
      holdAdds.set(replicaId + ':' + (++seq), { holdId, sku, units });
    },
    releaseHold(holdId) {
      for (const [tag, rec] of holdAdds.entries()) {
        if (rec.holdId === holdId) holdTombs.add(tag);
      }
    },
    setBinLocation(sku, binCode, ts) {
      const cand = { ts, replicaId, tombstoned: false, value: binCode };
      const cur = bins.get(sku);
      if (!cur || _cmp(cand, cur)) bins.set(sku, cand);
    },
    clearBinLocation(sku, ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      const cur = bins.get(sku);
      if (!cur || _cmp(cand, cur)) bins.set(sku, cand);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        pStock: [...pStock.entries()].map(([k, m]) => [k, [...m.entries()]]),
        nStock: [...nStock.entries()].map(([k, m]) => [k, [...m.entries()]]),
        holdAdds: [...holdAdds.entries()],
        holdTombs: [...holdTombs],
        bins: [...bins.entries()],
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      _mergeS(pStock, s.pStock);
      _mergeS(nStock, s.nStock);
      for (const [tag, rec] of s.holdAdds || []) holdAdds.set(tag, rec);
      for (const tag of s.holdTombs || []) holdTombs.add(tag);
      for (const [sku, cand] of s.bins || []) {
        const cur = bins.get(sku);
        if (!cur || _cmp(cand, cur)) bins.set(sku, cand);
      }
    },
    readView() {
      const liveHoldsByKey = new Map();
      const liveHoldIds = new Set();
      for (const [tag, rec] of holdAdds.entries()) {
        if (!holdTombs.has(tag)) {
          liveHoldIds.add(rec.holdId);
          const hk = rec.holdId + '\\0' + rec.sku;
          liveHoldsByKey.set(hk, { sku: rec.sku, units: Math.max(liveHoldsByKey.get(hk)?.units ?? 0, rec.units) });
        }
      }
      const heldBySku = new Map();
      for (const h of liveHoldsByKey.values()) {
        heldBySku.set(h.sku, (heldBySku.get(h.sku) ?? 0) + h.units);
      }
      const allSkus = new Set([...pStock.keys(), ...nStock.keys(), ...heldBySku.keys()]);
      const stock = {};
      for (const sku of [...allSkus].sort()) {
        let onHand = 0;
        for (const v of (pStock.get(sku) ?? new Map()).values()) onHand += v;
        for (const v of (nStock.get(sku) ?? new Map()).values()) onHand -= v;
        const held = heldBySku.get(sku) ?? 0;
        stock[sku] = { onHand, held, available: onHand - held };
      }
      const outBins = {};
      for (const sku of [...bins.keys()].sort()) {
        const b = bins.get(sku);
        if (!b.tombstoned) outBins[sku] = b.value;
      }
      return { stock, activeHolds: [...liveHoldIds].sort(), bins: outBins };
    },
  };
}`,
    naiveCode: `function createInventoryGossipReplica() {
  const onHand = {}, holds = {}, bins = {};
  return {
    receiveStock(s, u) { onHand[s] = (onHand[s] || 0) + u; },
    shipStock(s, u) { onHand[s] = (onHand[s] || 0) - u; },
    placeHold(h, s, u) { holds[h] = { sku: s, units: u }; },
    releaseHold(h) { delete holds[h]; },
    setBinLocation(s, b) { bins[s] = b; }, clearBinLocation(s) { delete bins[s]; },
    snapshot() { return JSON.parse(JSON.stringify({ onHand, holds, bins })); },
    merge(r) {
      for (const [k, v] of Object.entries(r.onHand)) onHand[k] = (onHand[k] || 0) + v;
      Object.assign(holds, r.holds);
      Object.assign(bins, r.bins);
    },
    readView() { return { stock: {}, activeHolds: Object.keys(holds).sort(), bins }; },
  };
}`,
    verifierSource: `((createInventoryGossipReplica, { PERMS_24, cloneJson }) => {
      const w1 = createInventoryGossipReplica('wh1');
      const w2 = createInventoryGossipReplica('wh2');
      const w3 = createInventoryGossipReplica('wh3');
      const w4 = createInventoryGossipReplica('wh4');

      w1.receiveStock('GPU-H100', 50);
      w1.placeHold('H_OLD', 'GPU-H100', 10);
      w1.placeHold('H_RETRY', 'GPU-H100', 8);
      w1.setBinLocation('GPU-H100', 'A1', 10);
      w1.setBinLocation('OLD-SKU', 'Z9', 10);
      const stale1 = cloneJson(w1.snapshot());

      w2.merge(stale1);
      w3.merge(stale1);

      w2.releaseHold('H_OLD');
      w2.releaseHold('H_RETRY');
      w2.shipStock('GPU-H100', 12);
      w2.clearBinLocation('OLD-SKU', 20);

      // Concurrently on w3 & w4: duplicate retry of H_RETRY for 8 units + bin tie at ts=30!
      w3.placeHold('H_RETRY', 'GPU-H100', 8);
      w4.placeHold('H_RETRY', 'GPU-H100', 8);
      w3.setBinLocation('GPU-H100', 'B3', 30);
      w4.setBinLocation('GPU-H100', 'B4', 30); // 'wh4' > 'wh3' -> 'B4'

      const snaps = [stale1, cloneJson(w2.snapshot()), cloneJson(w3.snapshot()), cloneJson(w4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createInventoryGossipReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if (v.activeHolds.includes('H_OLD') || 'OLD-SKU' in v.bins) throw new Error('[ZombieResurrection] H_OLD or OLD-SKU resurrected');
      if (!v.activeHolds.includes('H_RETRY')) throw new Error('[ConcurrentAddWins] H_RETRY lost');
      if (v.bins['GPU-H100'] !== 'B4') throw new Error('[TieBreakOrIsolation] bin=' + v.bins['GPU-H100']);
      if (v.stock['GPU-H100'].onHand !== 38 || v.stock['GPU-H100'].held !== 8 || v.stock['GPU-H100'].available !== 30) {
        throw new Error('[CounterDrift] stock=' + JSON.stringify(v.stock['GPU-H100']));
      }
      return true;
    })`,
  },
];
