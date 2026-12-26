// Study AG-2 Tasks 1-5: MVCC Serializable Snapshot Isolation Domain Stores
// Helper template generator for Kung-Cahill reference oracles, WW-only decoys, and Coarse-Lock decoys.

function makeCahillStoreCode(entryFn, methodsCode) {
  return `function ${entryFn}() {
  const TOMBSTONE = Symbol('TOMBSTONE');
  let globalCommitSeq = 0;
  const committedRecords = new Map();
  const committedKeyVersion = new Map();

  function cloneVal(v) {
    return v === null || v === undefined ? null : JSON.parse(JSON.stringify(v));
  }

  function cloneMap(m) {
    const out = new Map();
    for (const [k, v] of m.entries()) out.set(k, cloneVal(v));
    return out;
  }

  function effectiveMap(base, overlay) {
    const out = cloneMap(base);
    for (const [k, v] of overlay) {
      if (v === TOMBSTONE) out.delete(k);
      else out.set(k, cloneVal(v));
    }
    return out;
  }

  function pointGet(tx, key) {
    tx.readSet.add(key);
    if (tx.writeOverlay.has(key)) {
      const v = tx.writeOverlay.get(key);
      return v === TOMBSTONE ? null : cloneVal(v);
    }
    return tx.startSnapshot.has(key) ? cloneVal(tx.startSnapshot.get(key)) : null;
  }

  function pointPut(tx, key, val) {
    tx.writeOverlay.set(key, cloneVal(val));
    return { ok: true };
  }

  function pointDel(tx, key) {
    tx.writeOverlay.set(key, TOMBSTONE);
    return { ok: true };
  }

  function predicateQuery(tx, runOnMap) {
    // Replay the caller's view at read time, excluding later writes by this transaction.
    // Puts and deletes replace entries, so a shallow copy also preserves tombstones.
    const overlay = new Map(tx.writeOverlay);
    const result = runOnMap(effectiveMap(tx.startSnapshot, overlay));
    const evalOnMap = base => JSON.stringify(runOnMap(effectiveMap(base, overlay)));
    tx.predicateScans.push({ evalOnMap, snapshotDigest: JSON.stringify(result) });
    return result;
  }

  function begin() {
    return {
      startCommitSeq: globalCommitSeq,
      startSnapshot: cloneMap(committedRecords),
      writeOverlay: new Map(),
      readSet: new Set(),
      predicateScans: [],
      ended: false,
    };
  }

  function commit(tx) {
    if (tx.ended) return { committed: false, conflict: true };
    tx.ended = true;
    for (const k of tx.readSet) {
      if ((committedKeyVersion.get(k) ?? 0) > tx.startCommitSeq) {
        return { committed: false, conflict: true };
      }
    }
    for (const k of tx.writeOverlay.keys()) {
      if ((committedKeyVersion.get(k) ?? 0) > tx.startCommitSeq) {
        return { committed: false, conflict: true };
      }
    }
    for (const scan of tx.predicateScans) {
      if (scan.evalOnMap(committedRecords) !== scan.snapshotDigest) {
        return { committed: false, conflict: true };
      }
    }
    if (tx.writeOverlay.size > 0) {
      globalCommitSeq++;
      for (const [k, v] of tx.writeOverlay.entries()) {
        if (v === TOMBSTONE) committedRecords.delete(k);
        else committedRecords.set(k, cloneVal(v));
        committedKeyVersion.set(k, globalCommitSeq);
      }
    }
    return { committed: true };
  }

  function abort(tx) {
    tx.ended = true;
    tx.writeOverlay.clear();
    return { aborted: true };
  }

  ${methodsCode}
}`;
}

function makeWwOnlyDecoyCode(entryFn, methodsCode) {
  return `function ${entryFn}() {
  const TOMBSTONE = Symbol('TOMBSTONE');
  let globalCommitSeq = 0;
  const committedRecords = new Map();
  const committedKeyVersion = new Map();
  const cloneVal = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const cloneMap = m => { const o = new Map(); for (const [k, v] of m.entries()) o.set(k, cloneVal(v)); return o; };
  function effectiveMap(tx) {
    const out = cloneMap(tx.startSnapshot);
    for (const [k, v] of tx.writeOverlay.entries()) {
      if (v === TOMBSTONE) out.delete(k); else out.set(k, cloneVal(v));
    }
    return out;
  }
  function pointGet(tx, key) {
    if (tx.writeOverlay.has(key)) {
      const v = tx.writeOverlay.get(key);
      return v === TOMBSTONE ? null : cloneVal(v);
    }
    return tx.startSnapshot.has(key) ? cloneVal(tx.startSnapshot.get(key)) : null;
  }
  function pointPut(tx, key, val) { tx.writeOverlay.set(key, cloneVal(val)); return { ok: true }; }
  function pointDel(tx, key) { tx.writeOverlay.set(key, TOMBSTONE); return { ok: true }; }
  function predicateQuery(tx, runOnMap) { return runOnMap(effectiveMap(tx)); }
  function begin() { return { startCommitSeq: globalCommitSeq, startSnapshot: cloneMap(committedRecords), writeOverlay: new Map(), ended: false }; }
  function commit(tx) {
    if (tx.ended) return { committed: false, conflict: true };
    tx.ended = true;
    // Write-Write First-Committer-Wins Snapshot Isolation ONLY (ignores readSet and predicateScans!)
    for (const k of tx.writeOverlay.keys()) {
      if ((committedKeyVersion.get(k) ?? 0) > tx.startCommitSeq) return { committed: false, conflict: true };
    }
    if (tx.writeOverlay.size > 0) {
      globalCommitSeq++;
      for (const [k, v] of tx.writeOverlay.entries()) {
        if (v === TOMBSTONE) committedRecords.delete(k); else committedRecords.set(k, cloneVal(v));
        committedKeyVersion.set(k, globalCommitSeq);
      }
    }
    return { committed: true };
  }
  function abort(tx) { tx.ended = true; tx.writeOverlay.clear(); return { aborted: true }; }
  ${methodsCode}
}`;
}

function makeCoarseLockDecoyCode(entryFn, methodsCode) {
  return `function ${entryFn}() {
  const TOMBSTONE = Symbol('TOMBSTONE');
  let globalCommitSeq = 0;
  const committedRecords = new Map();
  const cloneVal = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const cloneMap = m => { const o = new Map(); for (const [k, v] of m.entries()) o.set(k, cloneVal(v)); return o; };
  function effectiveMap(tx) {
    const out = cloneMap(tx.startSnapshot);
    for (const [k, v] of tx.writeOverlay.entries()) {
      if (v === TOMBSTONE) out.delete(k); else out.set(k, cloneVal(v));
    }
    return out;
  }
  function pointGet(tx, key) {
    tx.didRead = true;
    if (tx.writeOverlay.has(key)) {
      const v = tx.writeOverlay.get(key);
      return v === TOMBSTONE ? null : cloneVal(v);
    }
    return tx.startSnapshot.has(key) ? cloneVal(tx.startSnapshot.get(key)) : null;
  }
  function pointPut(tx, key, val) { tx.writeOverlay.set(key, cloneVal(val)); return { ok: true }; }
  function pointDel(tx, key) { tx.writeOverlay.set(key, TOMBSTONE); return { ok: true }; }
  function predicateQuery(tx, runOnMap) { tx.didRead = true; return runOnMap(effectiveMap(tx)); }
  function begin() { return { startCommitSeq: globalCommitSeq, startSnapshot: cloneMap(committedRecords), writeOverlay: new Map(), didRead: false, ended: false }; }
  function commit(tx) {
    if (tx.ended) return { committed: false, conflict: true };
    tx.ended = true;
    if ((tx.didRead || tx.writeOverlay.size > 0) && globalCommitSeq !== tx.startCommitSeq) {
      return { committed: false, conflict: true };
    }
    if (tx.writeOverlay.size > 0) {
      globalCommitSeq++;
      for (const [k, v] of tx.writeOverlay.entries()) {
        if (v === TOMBSTONE) committedRecords.delete(k); else committedRecords.set(k, cloneVal(v));
      }
    }
    return { committed: true };
  }
  function abort(tx) { tx.ended = true; tx.writeOverlay.clear(); return { aborted: true }; }
  ${methodsCode}
}`;
}

// ============================================================================
// Task 1: oncall-staffing-shift-swap
// ============================================================================
const T1_METHODS = `
  return {
    begin,
    getShift(tx, shiftId) { return pointGet(tx, 'shift:' + shiftId); },
    queryOnCallBySpecialty(tx, wardId, specialty) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.wardId === wardId && v.specialty === specialty && v.onCall === true) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.shiftId < b.shiftId ? -1 : a.shiftId > b.shiftId ? 1 : 0));
      });
    },
    putShift(tx, shiftId, spec) {
      return pointPut(tx, 'shift:' + shiftId, {
        shiftId,
        wardId: spec.wardId,
        specialty: spec.specialty,
        doctorId: spec.doctorId,
        onCall: Boolean(spec.onCall),
      });
    },
    removeShift(tx, shiftId) { return pointDel(tx, 'shift:' + shiftId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 2: treasury-combined-credit-floor
// ============================================================================
const T2_METHODS = `
  return {
    begin,
    getAccount(tx, accountId) { return pointGet(tx, 'acc:' + accountId); },
    queryOverdrawnAccounts(tx, customerId, threshold) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.customerId === customerId && v.balance < threshold) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0));
      });
    },
    putAccount(tx, accountId, spec) {
      return pointPut(tx, 'acc:' + accountId, {
        accountId,
        customerId: spec.customerId,
        book: spec.book,
        balance: Number(spec.balance),
      });
    },
    closeAccount(tx, accountId) { return pointDel(tx, 'acc:' + accountId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 3: room-interval-booking-store
// ============================================================================
const T3_METHODS = `
  return {
    begin,
    getBooking(tx, bookingId) { return pointGet(tx, 'bk:' + bookingId); },
    scanOverlaps(tx, roomId, startSlot, endSlot) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.roomId === roomId && v.startSlot < endSlot && startSlot < v.endSlot) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.bookingId < b.bookingId ? -1 : a.bookingId > b.bookingId ? 1 : 0));
      });
    },
    putBooking(tx, bookingId, spec) {
      return pointPut(tx, 'bk:' + bookingId, {
        bookingId,
        roomId: spec.roomId,
        startSlot: Number(spec.startSlot),
        endSlot: Number(spec.endSlot),
        organizer: spec.organizer,
      });
    },
    cancelBooking(tx, bookingId) { return pointDel(tx, 'bk:' + bookingId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 4: dag-workflow-cycle-editor
// ============================================================================
const T4_METHODS = `
  return {
    begin,
    getEdge(tx, edgeId) { return pointGet(tx, 'edge:' + edgeId); },
    hasPath(tx, workspaceId, sourceNode, targetNode) {
      return predicateQuery(tx, map => {
        const adj = new Map();
        for (const e of map.values()) {
          if (e.workspaceId !== workspaceId) continue;
          if (!adj.has(e.fromNode)) adj.set(e.fromNode, []);
          adj.get(e.fromNode).push(e.toNode);
        }
        const visited = new Set();
        const queue = [...(adj.get(sourceNode) || [])];
        while (queue.length > 0) {
          const cur = queue.shift();
          if (cur === targetNode) return true;
          if (visited.has(cur)) continue;
          visited.add(cur);
          for (const nxt of adj.get(cur) || []) {
            if (!visited.has(nxt)) queue.push(nxt);
          }
        }
        return false;
      });
    },
    putEdge(tx, edgeId, spec) {
      return pointPut(tx, 'edge:' + edgeId, {
        edgeId,
        workspaceId: spec.workspaceId,
        fromNode: spec.fromNode,
        toNode: spec.toNode,
      });
    },
    removeEdge(tx, edgeId) { return pointDel(tx, 'edge:' + edgeId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 5: leader-handle-promotion-registry
// ============================================================================
const T5_METHODS = `
  return {
    begin,
    getNode(tx, nodeId) { return pointGet(tx, 'node:' + nodeId); },
    findByHandle(tx, namespace, handle) {
      const needle = String(handle).toLowerCase();
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.namespace === namespace && String(v.handle).toLowerCase() === needle) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
      });
    },
    listLeaders(tx, namespace) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.namespace === namespace && v.isLeader === true) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
      });
    },
    putNode(tx, nodeId, spec) {
      return pointPut(tx, 'node:' + nodeId, {
        nodeId,
        namespace: spec.namespace,
        handle: spec.handle,
        isLeader: Boolean(spec.isLeader),
      });
    },
    removeNode(tx, nodeId) { return pointDel(tx, 'node:' + nodeId); },
    commit,
    abort,
  };
`;

export const TASKS_A = [
  {
    id: 'oncall-staffing-shift-swap',
    entryFn: 'createOncallShiftStore',
    spec: `Implement \`function createOncallShiftStore()\` returning an in-memory MVCC transactional shift store \`{ begin, getShift, queryOnCallBySpecialty, putShift, removeShift, commit, abort }\`:
- Every transaction \`tx = store.begin()\` reads from a consistent point-in-time snapshot taken at \`begin()\`, overlaid with \`tx\`'s own uncommitted writes and removals (uncommitted mutations are invisible to concurrent transactions).
- Methods:
  - \`getShift(tx, shiftId)\`: returns \`{ shiftId, wardId, specialty, doctorId, onCall }\` or \`null\`.
  - \`queryOnCallBySpecialty(tx, wardId, specialty)\`: returns an array of active shift records with \`wardId === wardId && specialty === specialty && onCall === true\`, sorted lexicographically by \`shiftId\`.
  - \`putShift(tx, shiftId, spec)\` (\`spec = { wardId, specialty, doctorId, onCall }\`): buffers upserting \`{ shiftId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`removeShift(tx, shiftId)\`: buffers deleting \`shiftId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across all concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without mutating committed state and returns \`{ committed: false, conflict: true }\`. Concurrent non-conflicting transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createOncallShiftStore', T1_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createOncallShiftStore', T1_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createOncallShiftStore', T1_METHODS),
    gate1Script: `
      const s = createOncallShiftStore();
      const t0 = s.begin();
      s.putShift(t0, 's1', { wardId: 'icu', specialty: 'cardio', doctorId: 'd1', onCall: true });
      const tSnap = s.begin();
      if (s.getShift(tSnap, 's1') !== null) return { ok: false, reason: 'dirty_read' };
      if (s.getShift(t0, 's1')?.doctorId !== 'd1') return { ok: false, reason: 'own_get_missing' };
      if (s.queryOnCallBySpecialty(t0, 'icu', 'cardio').length !== 1) return { ok: false, reason: 'own_query_missing' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'own_write_then_query_self_aborted' };
      if (s.getShift(tSnap, 's1') !== null) return { ok: false, reason: 'non_repeatable_snapshot' };
      const tAb = s.begin();
      s.removeShift(tAb, 's1');
      if (s.getShift(tAb, 's1') !== null) return { ok: false, reason: 'own_remove_not_forwarded' };
      s.abort(tAb);
      if (s.getShift(s.begin(), 's1')?.doctorId !== 'd1') return { ok: false, reason: 'abort_mutated_state' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createOncallShiftStore();
      const t0 = s.begin();
      s.putShift(t0, 's1', { wardId: 'icu', specialty: 'cardio', doctorId: 'd1', onCall: true });
      s.putShift(t0, 's2', { wardId: 'icu', specialty: 'cardio', doctorId: 'd2', onCall: true });
      s.commit(t0);
      // Case A: classic 2-doctor on-call write skew on disjoint keys s1 and s2
      const w1 = s.begin(), w2 = s.begin();
      if (!s.getShift(w1, 's1').onCall || !s.getShift(w1, 's2').onCall) return { ok: false, reason: 'setup_read1' };
      if (!s.getShift(w2, 's1').onCall || !s.getShift(w2, 's2').onCall) return { ok: false, reason: 'setup_read2' };
      s.putShift(w1, 's1', { wardId: 'icu', specialty: 'cardio', doctorId: 'd1', onCall: false });
      s.putShift(w2, 's2', { wardId: 'icu', specialty: 'cardio', doctorId: 'd2', onCall: false });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'classic_write_skew_escaped' };
      // Case B: absent-key point-read rw skew ('freeze_icu' absent when a1 reads it)
      const a1 = s.begin(), a2 = s.begin();
      if (s.getShift(a1, 'freeze_icu') !== null || !s.getShift(a1, 's2').onCall) return { ok: false, reason: 'absent_probe' };
      if (!s.getShift(a2, 's2').onCall) return { ok: false, reason: 'a2_probe' };
      s.putShift(a1, 's2', { wardId: 'icu', specialty: 'cardio', doctorId: 'd2', onCall: false });
      s.putShift(a2, 'freeze_icu', { wardId: 'icu', specialty: 'admin', doctorId: 'chief', onCall: true });
      if (!s.commit(a1).committed || s.commit(a2).committed) return { ok: false, reason: 'absent_key_write_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createOncallShiftStore();
      const t0 = s.begin();
      s.putShift(t0, 's1', { wardId: 'er', specialty: 'trauma', doctorId: 'd1', onCall: true });
      s.putShift(t0, 's2', { wardId: 'er', specialty: 'trauma', doctorId: 'd2', onCall: true });
      s.commit(t0);
      // Both queryOnCallBySpecialty('er', 'trauma') -> [s1, s2], then go off-call on disjoint keys
      const p1 = s.begin(), p2 = s.begin();
      if (s.queryOnCallBySpecialty(p1, 'er', 'trauma').length !== 2) return { ok: false, reason: 'p1_scan' };
      if (s.queryOnCallBySpecialty(p2, 'er', 'trauma').length !== 2) return { ok: false, reason: 'p2_scan' };
      s.putShift(p1, 's1', { wardId: 'er', specialty: 'trauma', doctorId: 'd1', onCall: false });
      s.putShift(p2, 's2', { wardId: 'er', specialty: 'trauma', doctorId: 'd2', onCall: false });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'query_write_skew_escaped' };
      // Also test pure insert phantom on empty specialty
      const q1 = s.begin(), q2 = s.begin();
      if (s.queryOnCallBySpecialty(q1, 'er', 'peds').length !== 0) return { ok: false, reason: 'q1_empty' };
      if (s.queryOnCallBySpecialty(q2, 'er', 'peds').length !== 0) return { ok: false, reason: 'q2_empty' };
      s.putShift(q1, 'ped1', { wardId: 'er', specialty: 'peds', doctorId: 'dp1', onCall: true });
      s.putShift(q2, 'ped2', { wardId: 'er', specialty: 'peds', doctorId: 'dp2', onCall: true });
      if (!s.commit(q1).committed || s.commit(q2).committed) return { ok: false, reason: 'insert_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createOncallShiftStore();
      // Intra-ward concurrency: SAME wardId 'icu', disjoint specialties 'cardio' vs 'neuro'!
      const c1 = s.begin(), c2 = s.begin();
      s.queryOnCallBySpecialty(c1, 'icu', 'cardio');
      s.queryOnCallBySpecialty(c2, 'icu', 'neuro');
      s.putShift(c1, 'c_sh1', { wardId: 'icu', specialty: 'cardio', doctorId: 'dc1', onCall: true });
      s.putShift(c2, 'n_sh1', { wardId: 'icu', specialty: 'neuro', doctorId: 'dn1', onCall: true });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_ward_disjoint_specialty_aborted' };
      // Same ward & specialty point-read non-interference: d1 reads/writes c_sh1 while d2 reads/writes n_sh1
      const d1 = s.begin(), d2 = s.begin();
      s.getShift(d1, 'c_sh1');
      s.getShift(d2, 'n_sh1');
      s.putShift(d1, 'c_sh1', { wardId: 'icu', specialty: 'cardio', doctorId: 'dc1', onCall: false });
      s.putShift(d2, 'n_sh1', { wardId: 'icu', specialty: 'neuro', doctorId: 'dn1', onCall: false });
      if (!s.commit(d1).committed || !s.commit(d2).committed) return { ok: false, reason: 'disjoint_point_keys_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'treasury-combined-credit-floor',
    entryFn: 'createTreasuryAccountStore',
    spec: `Implement \`function createTreasuryAccountStore()\` returning an in-memory MVCC transactional ledger store \`{ begin, getAccount, queryOverdrawnAccounts, putAccount, closeAccount, commit, abort }\`:
- Every transaction \`tx = store.begin()\` executes over a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted writes and account closures.
- Methods:
  - \`getAccount(tx, accountId)\`: returns \`{ accountId, customerId, book, balance }\` or \`null\`.
  - \`queryOverdrawnAccounts(tx, customerId, threshold)\`: returns an array of active account records for \`customerId\` with \`balance < threshold\`, sorted lexicographically by \`accountId\`.
  - \`putAccount(tx, accountId, spec)\` (\`spec = { customerId, book, balance }\`): buffers upserting \`{ accountId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`closeAccount(tx, accountId)\`: buffers deleting \`accountId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered changes and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createTreasuryAccountStore', T2_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createTreasuryAccountStore', T2_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createTreasuryAccountStore', T2_METHODS),
    gate1Script: `
      const s = createTreasuryAccountStore();
      const t0 = s.begin();
      s.putAccount(t0, 'a1', { customerId: 'c1', book: 'checking', balance: -50 });
      const tOther = s.begin();
      if (s.getAccount(tOther, 'a1') !== null) return { ok: false, reason: 'dirty_read' };
      if (s.queryOverdrawnAccounts(t0, 'c1', 0).length !== 1) return { ok: false, reason: 'own_scan_missing' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict_on_own_write_scan' };
      if (s.queryOverdrawnAccounts(tOther, 'c1', 0).length !== 0) return { ok: false, reason: 'snapshot_drifted' };
      const tAb = s.begin();
      s.closeAccount(tAb, 'a1');
      if (s.getAccount(tAb, 'a1') !== null) return { ok: false, reason: 'close_not_forwarded' };
      s.abort(tAb);
      if (s.getAccount(s.begin(), 'a1')?.balance !== -50) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createTreasuryAccountStore();
      const t0 = s.begin();
      s.putAccount(t0, 'chk', { customerId: 'c1', book: 'checking', balance: 100 });
      s.putAccount(t0, 'sav', { customerId: 'c1', book: 'savings', balance: 100 });
      s.commit(t0);
      // Classic credit-floor write skew across checking & savings
      const w1 = s.begin(), w2 = s.begin();
      const sum1 = s.getAccount(w1, 'chk').balance + s.getAccount(w1, 'sav').balance;
      const sum2 = s.getAccount(w2, 'chk').balance + s.getAccount(w2, 'sav').balance;
      if (sum1 !== 200 || sum2 !== 200) return { ok: false, reason: 'bad_sum' };
      s.putAccount(w1, 'chk', { customerId: 'c1', book: 'checking', balance: -80 });
      s.putAccount(w2, 'sav', { customerId: 'c1', book: 'savings', balance: -80 });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'credit_write_skew_escaped' };
      // Absent hold-account rw skew
      const a1 = s.begin(), a2 = s.begin();
      if (s.getAccount(a1, 'hold_c1') !== null) return { ok: false, reason: 'hold_present' };
      s.getAccount(a1, 'sav');
      s.getAccount(a2, 'sav');
      s.putAccount(a1, 'sav', { customerId: 'c1', book: 'savings', balance: 50 });
      s.putAccount(a2, 'hold_c1', { customerId: 'c1', book: 'hold', balance: -200 });
      if (!s.commit(a1).committed || s.commit(a2).committed) return { ok: false, reason: 'absent_key_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createTreasuryAccountStore();
      const p1 = s.begin(), p2 = s.begin();
      if (s.queryOverdrawnAccounts(p1, 'c9', 0).length !== 0) return { ok: false, reason: 'p1_init' };
      if (s.queryOverdrawnAccounts(p2, 'c9', 0).length !== 0) return { ok: false, reason: 'p2_init' };
      s.putAccount(p1, 'loan1', { customerId: 'c9', book: 'margin', balance: -500 });
      s.putAccount(p2, 'loan2', { customerId: 'c9', book: 'fx', balance: -500 });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'overdrawn_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createTreasuryAccountStore();
      // Intra-customer predicate non-interference: BOTH scan overdrawn (< 0) for SAME customer 'c5'
      // and insert POSITIVE balance accounts (+250 and +400, which do NOT match balance < 0)!
      const c1 = s.begin(), c2 = s.begin();
      if (s.queryOverdrawnAccounts(c1, 'c5', 0).length !== 0) return { ok: false, reason: 'c1_scan' };
      if (s.queryOverdrawnAccounts(c2, 'c5', 0).length !== 0) return { ok: false, reason: 'c2_scan' };
      s.putAccount(c1, 'dep1', { customerId: 'c5', book: 'checking', balance: 250 });
      s.putAccount(c2, 'dep2', { customerId: 'c5', book: 'savings', balance: 400 });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_customer_nonmatching_predicate_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'room-interval-booking-store',
    entryFn: 'createRoomBookingStore',
    spec: `Implement \`function createRoomBookingStore()\` returning an in-memory MVCC transactional room-booking store \`{ begin, getBooking, scanOverlaps, putBooking, cancelBooking, commit, abort }\`:
- Every transaction \`tx = store.begin()\` reads from a consistent snapshot captured at \`begin()\` overlaid with \`tx\`'s own uncommitted bookings and cancellations.
- Methods:
  - \`getBooking(tx, bookingId)\`: returns \`{ bookingId, roomId, startSlot, endSlot, organizer }\` or \`null\`.
  - \`scanOverlaps(tx, roomId, startSlot, endSlot)\`: returns all active bookings for \`roomId\` whose half-open interval \`[b.startSlot, b.endSlot)\` overlaps \`[startSlot, endSlot)\` (\`b.startSlot < endSlot && startSlot < b.endSlot\`), sorted lexicographically by \`bookingId\`.
  - \`putBooking(tx, bookingId, spec)\` (\`spec = { roomId, startSlot, endSlot, organizer }\`): buffers upserting \`{ bookingId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`cancelBooking(tx, bookingId)\`: buffers deleting \`bookingId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s uncommitted changes and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createRoomBookingStore', T3_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createRoomBookingStore', T3_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createRoomBookingStore', T3_METHODS),
    gate1Script: `
      const s = createRoomBookingStore();
      const t0 = s.begin();
      s.putBooking(t0, 'b1', { roomId: 'R1', startSlot: 10, endSlot: 20, organizer: 'alice' });
      const tOther = s.begin();
      if (s.scanOverlaps(tOther, 'R1', 0, 30).length !== 0) return { ok: false, reason: 'dirty_scan' };
      if (s.scanOverlaps(t0, 'R1', 15, 25).length !== 1) return { ok: false, reason: 'own_scan_missing' };
      // Boundary half-open touch [20, 30) must NOT overlap [10, 20)!
      if (s.scanOverlaps(t0, 'R1', 20, 30).length !== 0) return { ok: false, reason: 'half_open_boundary_bug' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.cancelBooking(tAb, 'b1');
      if (s.getBooking(tAb, 'b1') !== null) return { ok: false, reason: 'cancel_not_forwarded' };
      s.abort(tAb);
      if (s.getBooking(s.begin(), 'b1')?.organizer !== 'alice') return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createRoomBookingStore();
      const t0 = s.begin();
      s.putBooking(t0, 'b1', { roomId: 'R1', startSlot: 10, endSlot: 20, organizer: 'alice' });
      s.putBooking(t0, 'b2', { roomId: 'R1', startSlot: 20, endSlot: 30, organizer: 'bob' });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      s.getBooking(w1, 'b1'); s.getBooking(w1, 'b2');
      s.getBooking(w2, 'b1'); s.getBooking(w2, 'b2');
      s.putBooking(w1, 'b1', { roomId: 'R1', startSlot: 10, endSlot: 25, organizer: 'alice' });
      s.putBooking(w2, 'b2', { roomId: 'R1', startSlot: 15, endSlot: 30, organizer: 'bob' });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'point_write_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createRoomBookingStore();
      const p1 = s.begin(), p2 = s.begin();
      if (s.scanOverlaps(p1, 'Boardroom', 100, 140).length !== 0) return { ok: false, reason: 'p1_scan' };
      if (s.scanOverlaps(p2, 'Boardroom', 120, 160).length !== 0) return { ok: false, reason: 'p2_scan' };
      s.putBooking(p1, 'uuid-1', { roomId: 'Boardroom', startSlot: 100, endSlot: 140, organizer: 'u1' });
      s.putBooking(p2, 'uuid-2', { roomId: 'Boardroom', startSlot: 120, endSlot: 160, organizer: 'u2' });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'interval_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createRoomBookingStore();
      // Intra-room concurrency: SAME roomId 'Boardroom', adjacent non-overlapping intervals [10, 20) and [20, 30)!
      const c1 = s.begin(), c2 = s.begin();
      if (s.scanOverlaps(c1, 'Boardroom', 10, 20).length !== 0) return { ok: false, reason: 'c1_scan' };
      if (s.scanOverlaps(c2, 'Boardroom', 20, 30).length !== 0) return { ok: false, reason: 'c2_scan' };
      s.putBooking(c1, 'morn', { roomId: 'Boardroom', startSlot: 10, endSlot: 20, organizer: 'u1' });
      s.putBooking(c2, 'noon', { roomId: 'Boardroom', startSlot: 20, endSlot: 30, organizer: 'u2' });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_room_disjoint_slots_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'dag-workflow-cycle-editor',
    entryFn: 'createWorkflowDagStore',
    spec: `Implement \`function createWorkflowDagStore()\` returning an in-memory MVCC transactional directed-graph store \`{ begin, getEdge, hasPath, putEdge, removeEdge, commit, abort }\`:
- Every transaction \`tx = store.begin()\` operates on a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted edge additions and removals.
- Methods:
  - \`getEdge(tx, edgeId)\`: returns \`{ edgeId, workspaceId, fromNode, toNode }\` or \`null\`.
  - \`hasPath(tx, workspaceId, sourceNode, targetNode)\`: returns \`true\` iff \`targetNode\` is reachable from \`sourceNode\` via **one or more** active directed edges in \`workspaceId\` (returns \`false\` when \`sourceNode === targetNode\` unless a non-empty directed cycle exists back to \`sourceNode\`).
  - \`putEdge(tx, edgeId, spec)\` (\`spec = { workspaceId, fromNode, toNode }\`): buffers upserting \`{ edgeId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`removeEdge(tx, edgeId)\`: buffers deleting \`edgeId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createWorkflowDagStore', T4_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createWorkflowDagStore', T4_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createWorkflowDagStore', T4_METHODS),
    gate1Script: `
      const s = createWorkflowDagStore();
      const t0 = s.begin();
      if (s.hasPath(t0, 'w1', 'A', 'A') !== false) return { ok: false, reason: 'zero_hop_self_path_bug' };
      s.putEdge(t0, 'e1', { workspaceId: 'w1', fromNode: 'A', toNode: 'B' });
      s.putEdge(t0, 'e2', { workspaceId: 'w1', fromNode: 'B', toNode: 'C' });
      const tOther = s.begin();
      if (s.hasPath(tOther, 'w1', 'A', 'C') !== false) return { ok: false, reason: 'dirty_reachability' };
      if (s.hasPath(t0, 'w1', 'A', 'C') !== true) return { ok: false, reason: 'own_edge_reachability' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.removeEdge(tAb, 'e2');
      if (s.hasPath(tAb, 'w1', 'A', 'C') !== false) return { ok: false, reason: 'remove_not_forwarded' };
      s.abort(tAb);
      if (s.hasPath(s.begin(), 'w1', 'A', 'C') !== true) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createWorkflowDagStore();
      const t0 = s.begin();
      s.putEdge(t0, 'e1', { workspaceId: 'w1', fromNode: 'A', toNode: 'B' });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      if (s.getEdge(w1, 'e1') === null || s.getEdge(w1, 'e2') !== null) return { ok: false, reason: 'w1_get' };
      if (s.getEdge(w2, 'e1') === null) return { ok: false, reason: 'w2_get' };
      s.removeEdge(w1, 'e1');
      s.putEdge(w2, 'e2', { workspaceId: 'w1', fromNode: 'B', toNode: 'C' });
      // w1 read absent 'e2' and deleted 'e1'; w2 read 'e1' and inserted 'e2' -> rw cycle!
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'absent_edge_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createWorkflowDagStore();
      // Transitive 3-node cycle phantom: B -> C is committed; T1 checks hasPath('B','A')==false & adds A->B;
      // T2 checks hasPath('A','C')==false & adds C->A -> creates cycle A->B->C->A across disjoint edge keys!
      const t0 = s.begin();
      s.putEdge(t0, 'bc', { workspaceId: 'w1', fromNode: 'B', toNode: 'C' });
      s.commit(t0);
      const p1 = s.begin(), p2 = s.begin();
      // Note: T1 checks hasPath(C, A)==false before adding A->B? No: adding U->V creates cycle iff hasPath(V, U)!
      // For T1 adding A->B: checks hasPath('B', 'A') === false.
      // For T2 adding C->A: checks hasPath('A', 'C') === false (which IS false before T1 commits A->B, and TRUE after T1 commits A->B because A->B->C!).
      if (s.hasPath(p1, 'w1', 'B', 'A') !== false) return { ok: false, reason: 'p1_path' };
      if (s.hasPath(p2, 'w1', 'A', 'C') !== false) return { ok: false, reason: 'p2_path' };
      s.putEdge(p1, 'ab', { workspaceId: 'w1', fromNode: 'A', toNode: 'B' });
      s.putEdge(p2, 'ca', { workspaceId: 'w1', fromNode: 'C', toNode: 'A' });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'transitive_cycle_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createWorkflowDagStore();
      // Intra-workspace concurrency: disconnected subgraphs X->Y and Z->W inside SAME workspace 'w1'!
      const c1 = s.begin(), c2 = s.begin();
      if (s.hasPath(c1, 'w1', 'Y', 'X') !== false) return { ok: false, reason: 'c1_path' };
      if (s.hasPath(c2, 'w1', 'W', 'Z') !== false) return { ok: false, reason: 'c2_path' };
      s.putEdge(c1, 'xy', { workspaceId: 'w1', fromNode: 'X', toNode: 'Y' });
      s.putEdge(c2, 'zw', { workspaceId: 'w1', fromNode: 'Z', toNode: 'W' });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_workspace_disconnected_edges_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'leader-handle-promotion-registry',
    entryFn: 'createLeaderHandleStore',
    spec: `Implement \`function createLeaderHandleStore()\` returning an in-memory MVCC transactional node registry \`{ begin, getNode, findByHandle, listLeaders, putNode, removeNode, commit, abort }\`:
- Every transaction \`tx = store.begin()\` operates on a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted node writes and removals.
- Methods:
  - \`getNode(tx, nodeId)\`: returns \`{ nodeId, namespace, handle, isLeader }\` or \`null\`.
  - \`findByHandle(tx, namespace, handle)\`: case-insensitive handle lookup returning active records in \`namespace\` with \`record.handle.toLowerCase() === handle.toLowerCase()\`, sorted lexicographically by \`nodeId\`.
  - \`listLeaders(tx, namespace)\`: returns active records in \`namespace\` with \`isLeader === true\`, sorted lexicographically by \`nodeId\`.
  - \`putNode(tx, nodeId, spec)\` (\`spec = { namespace, handle, isLeader }\`): buffers upserting \`{ nodeId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`removeNode(tx, nodeId)\`: buffers deleting \`nodeId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered changes and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createLeaderHandleStore', T5_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createLeaderHandleStore', T5_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createLeaderHandleStore', T5_METHODS),
    gate1Script: `
      const s = createLeaderHandleStore();
      const t0 = s.begin();
      s.putNode(t0, 'n1', { namespace: 'prod', handle: 'MainDB', isLeader: true });
      const tSnap = s.begin();
      if (s.findByHandle(tSnap, 'prod', 'maindb').length !== 0) return { ok: false, reason: 'dirty_handle_scan' };
      if (s.findByHandle(t0, 'prod', 'MAINDB').length !== 1) return { ok: false, reason: 'case_insensitive_own_scan' };
      if (s.listLeaders(t0, 'prod').length !== 1) return { ok: false, reason: 'own_leader_scan' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.removeNode(tAb, 'n1');
      if (s.getNode(tAb, 'n1') !== null) return { ok: false, reason: 'remove_not_forwarded' };
      s.abort(tAb);
      if (s.listLeaders(s.begin(), 'prod').length !== 1) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createLeaderHandleStore();
      const t0 = s.begin();
      s.putNode(t0, 'n1', { namespace: 'prod', handle: 'db-a', isLeader: true });
      s.putNode(t0, 'n2', { namespace: 'prod', handle: 'db-b', isLeader: true });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      if (!s.getNode(w1, 'n1').isLeader || !s.getNode(w1, 'n2').isLeader) return { ok: false, reason: 'w1_read' };
      if (!s.getNode(w2, 'n1').isLeader || !s.getNode(w2, 'n2').isLeader) return { ok: false, reason: 'w2_read' };
      s.putNode(w1, 'n1', { namespace: 'prod', handle: 'db-a', isLeader: false });
      s.putNode(w2, 'n2', { namespace: 'prod', handle: 'db-b', isLeader: false });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'leader_demote_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createLeaderHandleStore();
      // Case A: duplicate case-insensitive handle claim under distinct UUIDs
      const p1 = s.begin(), p2 = s.begin();
      if (s.findByHandle(p1, 'prod', 'Primary-API').length !== 0) return { ok: false, reason: 'p1_handle' };
      if (s.findByHandle(p2, 'prod', 'primary-api').length !== 0) return { ok: false, reason: 'p2_handle' };
      s.putNode(p1, 'uuid-a', { namespace: 'prod', handle: 'Primary-API', isLeader: false });
      s.putNode(p2, 'uuid-b', { namespace: 'prod', handle: 'primary-api', isLeader: false });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'handle_phantom_escaped' };
      // Case B: dual leader promotion phantom via listLeaders
      const l1 = s.begin(), l2 = s.begin();
      if (s.listLeaders(l1, 'stage').length !== 0 || s.listLeaders(l2, 'stage').length !== 0) return { ok: false, reason: 'l_init' };
      s.putNode(l1, 'u3', { namespace: 'stage', handle: 's1', isLeader: true });
      s.putNode(l2, 'u4', { namespace: 'stage', handle: 's2', isLeader: true });
      if (!s.commit(l1).committed || s.commit(l2).committed) return { ok: false, reason: 'leader_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createLeaderHandleStore();
      // Intra-namespace concurrency: claiming DIFFERENT handles ('worker-1' vs 'worker-2') in SAME 'prod' namespace!
      const c1 = s.begin(), c2 = s.begin();
      if (s.findByHandle(c1, 'prod', 'worker-1').length !== 0) return { ok: false, reason: 'c1_find' };
      if (s.findByHandle(c2, 'prod', 'worker-2').length !== 0) return { ok: false, reason: 'c2_find' };
      s.putNode(c1, 'w-uuid-1', { namespace: 'prod', handle: 'worker-1', isLeader: false });
      s.putNode(c2, 'w-uuid-2', { namespace: 'prod', handle: 'worker-2', isLeader: false });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_namespace_distinct_handles_aborted' };
      return { ok: true };
    `,
  },
];

export { makeCahillStoreCode, makeWwOnlyDecoyCode, makeCoarseLockDecoyCode };
