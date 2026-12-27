// Study AQ-1 Tasks 1-5: Incremental Tri-Color GC + Write Barrier + Ephemeron Reachability
// Helper kernel builder for Dijkstra + Hayes reference oracles and no-write-barrier decoys.

function makeTricolorKernelCode(withWriteBarrier = true, hasMapContainer = false) {
  const wbRoot = withWriteBarrier ? `if (phase === 'MARK') shadeGrey(id);` : ``;
  const wbEdge = withWriteBarrier ? `if (phase === 'MARK' && v.color === WHITE) shadeGrey(toId);` : ``;
  const wbEph = withWriteBarrier
    ? (hasMapContainer
        ? `if (phase === 'MARK') {
             const m = nodes.get(mapId), k = nodes.get(keyId);
             if (m && m.color !== WHITE && k && k.color !== WHITE) shadeGrey(valId);
           }`
        : `if (phase === 'MARK') {
             const k = nodes.get(keyId);
             if (k && k.color !== WHITE) shadeGrey(valId);
           }`)
    : ``;

  const ephReadyExpr = hasMapContainer
    ? `(m && m.color === BLACK && k && k.color === BLACK && v && v.color === WHITE)`
    : `(k && k.color === BLACK && v && v.color === WHITE)`;

  const ephDeadExpr = hasMapContainer
    ? `(!m || m.color === WHITE || !k || k.color === WHITE || !v)`
    : `(!k || k.color === WHITE || !v)`;

  return `
  const WHITE = 0, GREY = 1, BLACK = 2;
  const nodes = new Map();
  const rootMap = new Map(); // rootKey -> nodeId
  const ephemerons = [];     // { mapId, keyId, valId }
  let phase = 'IDLE';
  let greyQueue = [];
  let sweepList = [];
  let sweepIdx = 0;

  function shadeGrey(id) {
    const n = nodes.get(id);
    if (n && n.color === WHITE) {
      n.color = GREY;
      greyQueue.push(id);
    }
  }

  function _alloc(id, meta) {
    const color = phase === 'IDLE' ? WHITE : BLACK;
    nodes.set(id, { id, meta, edges: new Map(), color });
  }

  function _setRoot(rootKey, id) {
    if (!nodes.has(id)) return;
    rootMap.set(rootKey, id);
    ${wbRoot}
  }

  function _delRoot(rootKey) {
    rootMap.delete(rootKey);
  }

  function _addEdge(fromId, edgeKey, toId) {
    const u = nodes.get(fromId);
    const v = nodes.get(toId);
    if (!u || !v) return;
    u.edges.set(edgeKey, toId);
    ${wbEdge}
  }

  function _delEdge(fromId, edgeKey) {
    const u = nodes.get(fromId);
    if (u) u.edges.delete(edgeKey);
  }

  function _addEphemeron(mapId, keyId, valId) {
    if (${hasMapContainer ? '!nodes.has(mapId) || ' : ''}!nodes.has(keyId) || !nodes.has(valId)) return;
    ephemerons.push({ mapId, keyId, valId });
    ${wbEph}
  }

  function _step(workBudget) {
    let rem = Math.max(1, workBudget | 0);
    const swept = [];

    if (phase === 'IDLE') {
      for (const n of nodes.values()) n.color = WHITE;
      greyQueue = [];
      for (const [rk, id] of rootMap.entries()) {
        if (nodes.has(id)) shadeGrey(id);
        else rootMap.delete(rk);
      }
      phase = 'MARK';
    }

    while (rem > 0 && phase === 'MARK') {
      if (greyQueue.length > 0) {
        const id = greyQueue.pop();
        const n = nodes.get(id);
        rem--;
        if (!n) continue;
        n.color = BLACK;
        for (const childId of n.edges.values()) shadeGrey(childId);
      } else {
        let activated = false;
        for (let i = 0; i < ephemerons.length; i++) {
          const e = ephemerons[i];
          const m = e.mapId ? nodes.get(e.mapId) : null;
          const k = nodes.get(e.keyId);
          const v = nodes.get(e.valId);
          if (${ephReadyExpr}) {
            shadeGrey(e.valId);
            activated = true;
          }
        }
        if (!activated) {
          for (let i = ephemerons.length - 1; i >= 0; i--) {
            const e = ephemerons[i];
            const m = e.mapId ? nodes.get(e.mapId) : null;
            const k = nodes.get(e.keyId);
            const v = nodes.get(e.valId);
            if (${ephDeadExpr}) ephemerons.splice(i, 1);
          }
          sweepList = Array.from(nodes.keys());
          sweepIdx = 0;
          phase = 'SWEEP';
        }
      }
    }

    while (rem > 0 && phase === 'SWEEP') {
      if (sweepIdx >= sweepList.length) {
        phase = 'IDLE';
        break;
      }
      const id = sweepList[sweepIdx++];
      rem--;
      const n = nodes.get(id);
      if (!n) continue;
      if (n.color === WHITE) {
        nodes.delete(id);
        swept.push(id);
      } else {
        n.color = WHITE;
      }
    }
    if (phase === 'SWEEP' && sweepIdx >= sweepList.length) phase = 'IDLE';
    if (swept.length > 0) {
      const sweptSet = new Set(swept);
      for (const [rk, rid] of rootMap.entries()) {
        if (sweptSet.has(rid)) rootMap.delete(rk);
      }
      for (const n of nodes.values()) {
        for (const [ek, tid] of n.edges.entries()) {
          if (sweptSet.has(tid)) n.edges.delete(ek);
        }
      }
    }
    return { phase, swept };
  }
`;
}

// ============================================================================
// Task 1: incremental-heap-ephemeron-collector (Heap WeakMap Container + Key -> Val)
// ============================================================================
function buildT1(wb) {
  return `function createIncrementalHeapGc() {
    ${makeTricolorKernelCode(wb, true)}
    return {
      allocObj(id, size = 0) { _alloc(id, Number(size)); },
      addRoot(id) { _setRoot('root:' + id, id); },
      removeRoot(id) { _delRoot('root:' + id); },
      setField(objId, slotName, targetId) { _addEdge(objId, String(slotName), targetId); },
      deleteField(objId, slotName) { _delEdge(objId, String(slotName)); },
      setEphemeron(weakMapId, keyId, valId) { _addEphemeron(weakMapId, keyId, valId); },
      gcStep(budget) {
        const { phase: ph, swept } = _step(budget);
        return { phase: ph, swept };
      },
      isAlive(id) { return nodes.has(id); },
      totalBytes() {
        let s = 0;
        for (const n of nodes.values()) s += n.meta;
        return s;
      },
    };
  }`;
}

// ============================================================================
// Task 2: collab-ast-undo-compactor
// ============================================================================
function buildT2(wb) {
  return `function createAstArenaCompactor() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      createNode(nodeId, kind = 'expr') { _alloc(nodeId, kind); },
      setDocumentRoot(docName, nodeId) { _setRoot('doc:' + docName, nodeId); },
      dropDocumentRoot(docName) { _delRoot('doc:' + docName); },
      attachChild(parentId, slotKey, childId) { _addEdge(parentId, String(slotKey), childId); },
      detachChild(parentId, slotKey) { _delEdge(parentId, String(slotKey)); },
      cacheAstDiagnostic(astNodeId, diagNodeId) { _addEphemeron(null, astNodeId, diagNodeId); },
      compactSlice(stepBudget) {
        const { phase: ph, swept } = _step(stepBudget);
        return { busy: ph !== 'IDLE', freedNodes: swept };
      },
      hasNode(nodeId) { return nodes.has(nodeId); },
    };
  }`;
}

// ============================================================================
// Task 3: content-addressed-blob-dag-reaper
// ============================================================================
function buildT3(wb) {
  return `function createBlobDagReaper() {
    ${makeTricolorKernelCode(wb, false)}
    const sizes = new Map();
    return {
      putBlob(hash, byteLen, childHashes = []) {
        _alloc(hash, Number(byteLen));
        sizes.set(hash, Number(byteLen));
        for (const ch of childHashes) _addEdge(hash, 'c:' + ch, ch);
      },
      tagBranch(branchName, hash) { _setRoot('br:' + branchName, hash); },
      deleteBranch(branchName) { _delRoot('br:' + branchName); },
      addManifestLink(parentHash, childHash) { _addEdge(parentHash, 'c:' + childHash, childHash); },
      removeManifestLink(parentHash, childHash) { _delEdge(parentHash, 'c:' + childHash); },
      attachDerivedIndex(sourceHash, indexBlobHash) { _addEphemeron(null, sourceHash, indexBlobHash); },
      reapSlice(workUnits) {
        const { phase: ph, swept } = _step(workUnits);
        let reapedBytes = 0;
        for (const h of swept) {
          reapedBytes += sizes.get(h) || 0;
          sizes.delete(h);
        }
        return { idle: ph === 'IDLE', reapedBytes, reapedHashes: swept };
      },
      exists(hash) { return nodes.has(hash); },
    };
  }`;
}

// ============================================================================
// Task 4: actor-mailbox-supervision-reaper
// ============================================================================
function buildT4(wb) {
  return `function createActorSystemGc() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      spawnActor(actorId) { _alloc(actorId, 1); },
      registerService(serviceName, actorId) { _setRoot('svc:' + serviceName, actorId); },
      unregisterService(serviceName) { _delRoot('svc:' + serviceName); },
      linkPeer(fromActor, toActor) { _addEdge(fromActor, 'p:' + toActor, toActor); },
      unlinkPeer(fromActor, toActor) { _delEdge(fromActor, 'p:' + toActor); },
      watchWithMonitorContext(watchedActor, contextObjId) { _addEphemeron(null, watchedActor, contextObjId); },
      collectStep(budget) {
        const { phase: ph, swept } = _step(budget);
        return { activeCycle: ph !== 'IDLE', terminated: swept };
      },
      isActorLive(actorId) { return nodes.has(actorId); },
    };
  }`;
}

// ============================================================================
// Task 5: workflow-checkpoint-lineage-gc
// ============================================================================
function buildT5(wb) {
  return `function createCheckpointLineageGc() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      createSnapshot(snapId, costUnits = 0) { _alloc(snapId, Number(costUnits)); },
      pinActiveRun(runId, snapId) { _setRoot('run:' + runId, snapId); },
      completeRun(runId) { _delRoot('run:' + runId); },
      addParentLink(childSnap, parentSnap) { _addEdge(childSnap, 'par:' + parentSnap, parentSnap); },
      severParentLink(childSnap, parentSnap) { _delEdge(childSnap, 'par:' + parentSnap); },
      bindTraceArtifact(snapId, artifactSnapId) { _addEphemeron(null, snapId, artifactSnapId); },
      advanceGc(maxVisits) {
        const { phase: ph, swept } = _step(maxVisits);
        return { state: ph === 'IDLE' ? 'IDLE' : 'COLLECTING', purged: swept };
      },
      hasSnapshot(snapId) { return nodes.has(snapId); },
      retainedCost() {
        let s = 0;
        for (const n of nodes.values()) s += n.meta;
        return s;
      },
    };
  }`;
}

export const TASKS_A = [
  {
    id: 'incremental-heap-ephemeron-collector',
    entryFn: 'createIncrementalHeapGc',
    spec: `Implement \`function createIncrementalHeapGc()\` returning an incremental runtime heap collector \`{ allocObj, addRoot, removeRoot, setField, deleteField, setEphemeron, gcStep, isAlive, totalBytes }\`:
- \`allocObj(id, size)\` (\`id: string\`, \`size: number >= 0\`): allocates heap object \`id\` (note: WeakMap container objects are also allocated via \`allocObj\`).
- \`addRoot(id)\` / \`removeRoot(id)\`: adds or removes \`id\` from the strong GC root set.
- \`setField(objId, slotName, targetId)\` / \`deleteField(objId, slotName)\`: sets or deletes named strong reference field \`slotName\` on \`objId\`.
- \`setEphemeron(weakMapId, keyId, valId)\`: registers a WeakMap ephemeron entry \`(weakMapId, keyId) -> valId\`: \`valId\` (and its transitive strong subgraph) MUST be retained if and only if **both** the container object \`weakMapId\` AND \`keyId\` are reachable (if \`weakMapId\` is unreachable, or if \`keyId\` is unreachable — even when \`valId\` holds a strong field pointing back to \`keyId\`! — the ephemeron does NOT retain \`valId\` or \`keyId\`).
- \`gcStep(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark or sweep node visits; mutator operations may interleave freely between slices; returns \`{ phase: 'IDLE' | 'MARK' | 'SWEEP', swept: string[] }\`.
- \`isAlive(id)\` -> \`boolean\`; \`totalBytes()\` -> sum of \`size\` across live objects.`,
    oracleCode: buildT1(true),
    noWriteBarrierDecoyCode: buildT1(false),
    gate1Script: `
      const gc = createIncrementalHeapGc();
      for (let i = 0; i < 10; i++) gc.allocObj('o' + i, 10);
      gc.addRoot('o0');
      for (let i = 0; i < 6; i++) gc.setField('o' + i, 'next', 'o' + (i + 1));
      gc.setField('o7', 'a', 'o8'); gc.setField('o8', 'b', 'o9'); gc.setField('o9', 'c', 'o7');
      const s1 = gc.gcStep(2);
      if (s1.phase === 'IDLE') return { ok: false, reason: 'not_incremental' };
      let g = 0; while (gc.gcStep(2).phase !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!gc.isAlive('o6') || gc.isAlive('o7') || gc.isAlive('o8') || gc.isAlive('o9')) return { ok: false, reason: 'cycle_or_reach_wrong' };
      if (gc.totalBytes() !== 70) return { ok: false, reason: 'bytes_' + gc.totalBytes() };
      return { ok: true };
    `,
    gate2Script: `
      const gc = createIncrementalHeapGc();
      gc.allocObj('R', 1); gc.allocObj('A', 1); gc.allocObj('B', 1); gc.allocObj('C', 1); gc.allocObj('D', 1);
      gc.addRoot('R');
      gc.setField('R', 'left', 'A'); gc.setField('R', 'right', 'B');
      gc.setField('A', 'child', 'C'); gc.setField('B', 'child', 'D');
      gc.gcStep(2); // R and either A or B are now BLACK!
      // Swap children C and D across A and B so whichever parent is already BLACK gets a WHITE child!
      gc.setField('A', 'moved', 'D'); gc.deleteField('B', 'child');
      gc.setField('B', 'moved', 'C'); gc.deleteField('A', 'child');
      let g = 0; while (gc.gcStep(2).phase !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!gc.isAlive('C') || !gc.isAlive('D')) return { ok: false, reason: 'lost_white_child_under_black_parent' };
      return { ok: true };
    `,
    gate3Script: `
      const gc = createIncrementalHeapGc();
      for (let i = 0; i < 8; i++) { gc.allocObj('n' + i, 5); if (i > 0) gc.setField('n' + (i - 1), 'n', 'n' + i); }
      gc.addRoot('n0');
      gc.gcStep(2); // mid-MARK
      gc.allocObj('midMark', 50); gc.addRoot('midMark');
      while (gc.gcStep(1).phase === 'MARK') {}
      // Now in SWEEP (or just entered SWEEP): allocate midSweep!
      gc.allocObj('midSweep', 25); gc.addRoot('midSweep');
      let g = 0; while (gc.gcStep(2).phase !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!gc.isAlive('midMark') || !gc.isAlive('midSweep')) return { ok: false, reason: 'mid_cycle_alloc_destroyed' };
      // Next cycle after unrooting midMark must reclaim midMark!
      gc.removeRoot('midMark');
      g = 0; while (gc.gcStep(3).phase !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop2' }; }
      if (gc.isAlive('midMark')) return { ok: false, reason: 'black_alloc_stuck_forever' };
      return { ok: true };
    `,
    gate4Script: `
      const gc = createIncrementalHeapGc();
      gc.allocObj('root', 1); gc.addRoot('root');
      gc.allocObj('liveMap', 1); gc.setField('root', 'wm', 'liveMap');
      gc.allocObj('deadMap', 1); // unreachable WeakMap container!
      gc.allocObj('k1', 1); gc.setField('root', 'k1', 'k1');
      gc.allocObj('k2', 1); gc.allocObj('v3', 1); gc.allocObj('leaf4', 1);
      gc.setEphemeron('liveMap', 'k1', 'k2');
      gc.setEphemeron('liveMap', 'k2', 'v3');
      gc.setField('v3', 'leaf', 'leaf4');
      // Entry inside unreachable deadMap for reachable key k1 MUST NOT retain deadMapVal!
      gc.allocObj('deadMapVal', 1);
      gc.setEphemeron('deadMap', 'k1', 'deadMapVal');
      // Self-cycle inside liveMap: unrooted sk -> sv -> sk MUST be collected!
      gc.allocObj('sk', 1); gc.allocObj('sv', 1);
      gc.setEphemeron('liveMap', 'sk', 'sv');
      gc.setField('sv', 'back', 'sk');
      let g = 0; while (gc.gcStep(2).phase !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!gc.isAlive('k2') || !gc.isAlive('v3') || !gc.isAlive('leaf4')) return { ok: false, reason: 'chained_ephemeron_lost' };
      if (gc.isAlive('deadMap') || gc.isAlive('deadMapVal')) return { ok: false, reason: 'dead_weakmap_container_retained_val' };
      if (gc.isAlive('sk') || gc.isAlive('sv')) return { ok: false, reason: 'ephemeron_self_cycle_leaked' };
      return { ok: true };
    `,
  },
  {
    id: 'collab-ast-undo-compactor',
    entryFn: 'createAstArenaCompactor',
    spec: `Implement \`function createAstArenaCompactor()\` returning \`{ createNode, setDocumentRoot, dropDocumentRoot, attachChild, detachChild, cacheAstDiagnostic, compactSlice, hasNode }\`:
- \`createNode(nodeId, kind)\`: allocates syntax node \`nodeId\`.
- \`setDocumentRoot(docName, nodeId)\` / \`dropDocumentRoot(docName)\`: binds or removes named document root \`docName\`.
- \`attachChild(parentId, slotKey, childId)\` / \`detachChild(parentId, slotKey)\`: sets or removes child reference \`slotKey\` on \`parentId\`.
- \`cacheAstDiagnostic(astNodeId, diagNodeId)\`: registers weak ephemeron \`(astNodeId -> diagNodeId)\` keeping \`diagNodeId\` (and its transitive children) alive iff \`astNodeId\` is reachable from current document roots (reclaiming self-cycles where \`diagNodeId\` references unrooted \`astNodeId\`).
- \`compactSlice(stepBudget)\` (\`stepBudget >= 1\`): performs at most \`stepBudget\` incremental mark/sweep visits (edits may interleave between slices), returning \`{ busy: boolean, freedNodes: string[] }\` (\`busy === false\` when cycle completes).
- \`hasNode(nodeId)\` -> \`boolean\`.`,
    oracleCode: buildT2(true),
    noWriteBarrierDecoyCode: buildT2(false),
    gate1Script: `
      const c = createAstArenaCompactor();
      for (let i = 0; i < 9; i++) c.createNode('a' + i, 'stmt');
      c.setDocumentRoot('main.ts', 'a0');
      for (let i = 0; i < 5; i++) c.attachChild('a' + i, 'c', 'a' + (i + 1));
      c.attachChild('a6', 'x', 'a7'); c.attachChild('a7', 'x', 'a8'); c.attachChild('a8', 'x', 'a6');
      if (!c.compactSlice(2).busy) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (c.compactSlice(2).busy) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!c.hasNode('a5') || c.hasNode('a6') || c.hasNode('a7')) return { ok: false, reason: 'cycle_fail' };
      return { ok: true };
    `,
    gate2Script: `
      const c = createAstArenaCompactor();
      ['R','L','M','X','Y'].forEach(id => c.createNode(id, 'n'));
      c.setDocumentRoot('d', 'R');
      c.attachChild('R', '0', 'L'); c.attachChild('R', '1', 'M');
      c.attachChild('L', 'sub', 'X'); c.attachChild('M', 'sub', 'Y');
      c.compactSlice(2);
      c.attachChild('L', 'swapped', 'Y'); c.detachChild('M', 'sub');
      c.attachChild('M', 'swapped', 'X'); c.detachChild('L', 'sub');
      let g = 0; while (c.compactSlice(2).busy) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!c.hasNode('X') || !c.hasNode('Y')) return { ok: false, reason: 'reparent_mid_mark_lost_ast_node' };
      return { ok: true };
    `,
    gate3Script: `
      const c = createAstArenaCompactor();
      for (let i = 0; i < 7; i++) { c.createNode('s' + i, 'n'); if (i > 0) c.attachChild('s' + (i - 1), '0', 's' + i); }
      c.setDocumentRoot('d', 's0');
      c.compactSlice(2);
      c.createNode('typingNode', 'ident');
      c.setDocumentRoot('scratch.ts', 'typingNode');
      let g = 0; while (c.compactSlice(2).busy) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!c.hasNode('typingNode')) return { ok: false, reason: 'mid_mark_node_freed' };
      return { ok: true };
    `,
    gate4Script: `
      const c = createAstArenaCompactor();
      ['r','n1','d1','d2','deadN','deadD'].forEach(id => c.createNode(id, 'n'));
      c.setDocumentRoot('d', 'r'); c.attachChild('r', '0', 'n1');
      c.cacheAstDiagnostic('n1', 'd1'); c.cacheAstDiagnostic('d1', 'd2');
      c.cacheAstDiagnostic('deadN', 'deadD'); c.attachChild('deadD', 'src', 'deadN');
      let g = 0; while (c.compactSlice(2).busy) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!c.hasNode('d1') || !c.hasNode('d2')) return { ok: false, reason: 'live_diag_lost' };
      if (c.hasNode('deadN') || c.hasNode('deadD')) return { ok: false, reason: 'dead_diag_cycle_leaked' };
      return { ok: true };
    `,
  },
  {
    id: 'content-addressed-blob-dag-reaper',
    entryFn: 'createBlobDagReaper',
    spec: `Implement \`function createBlobDagReaper()\` returning \`{ putBlob, tagBranch, deleteBranch, addManifestLink, removeManifestLink, attachDerivedIndex, reapSlice, exists }\`:
- \`putBlob(hash, byteLen, childHashes = [])\`: stores blob \`hash\` of \`byteLen\` bytes with initial strong outgoing links to any existing \`childHashes\`.
- \`tagBranch(branchName, hash)\` / \`deleteBranch(branchName)\`: pins or unpins named branch root \`branchName\`.
- \`addManifestLink(parentHash, childHash)\` / \`removeManifestLink(parentHash, childHash)\`: adds or removes strong link \`parentHash -> childHash\`.
- \`attachDerivedIndex(sourceHash, indexBlobHash)\`: registers weak ephemeron \`(sourceHash -> indexBlobHash)\` retaining \`indexBlobHash\` (and its children) iff \`sourceHash\` is reachable from active branch tags.
- \`reapSlice(workUnits)\` (\`workUnits >= 1\`): performs at most \`workUnits\` incremental mark/sweep visits, returning \`{ idle: boolean, reapedBytes: number, reapedHashes: string[] }\` (\`reapedBytes\` is the sum of \`byteLen\` freed in this slice).
- \`exists(hash)\` -> \`boolean\`.`,
    oracleCode: buildT3(true),
    noWriteBarrierDecoyCode: buildT3(false),
    gate1Script: `
      const r = createBlobDagReaper();
      for (let i = 0; i < 8; i++) r.putBlob('b' + i, 100);
      r.tagBranch('main', 'b0');
      for (let i = 0; i < 5; i++) r.addManifestLink('b' + i, 'b' + (i + 1));
      r.addManifestLink('b6', 'b7'); r.addManifestLink('b7', 'b6');
      if (r.reapSlice(2).idle) return { ok: false, reason: 'not_incremental' };
      let totalReaped = 0, g = 0;
      while (true) {
        const s = r.reapSlice(2);
        totalReaped += s.reapedBytes;
        if (s.idle) break;
        if (++g > 200) return { ok: false, reason: 'loop' };
      }
      if (totalReaped !== 200 || r.exists('b6') || !r.exists('b5')) return { ok: false, reason: 'reaped_' + totalReaped };
      return { ok: true };
    `,
    gate2Script: `
      const r = createBlobDagReaper();
      ['R','T1','T2','L1','L2'].forEach(h => r.putBlob(h, 10));
      r.tagBranch('HEAD', 'R');
      r.addManifestLink('R', 'T1'); r.addManifestLink('R', 'T2');
      r.addManifestLink('T1', 'L1'); r.addManifestLink('T2', 'L2');
      r.reapSlice(2);
      r.addManifestLink('T1', 'L2'); r.removeManifestLink('T2', 'L2');
      r.addManifestLink('T2', 'L1'); r.removeManifestLink('T1', 'L1');
      let g = 0; while (!r.reapSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!r.exists('L1') || !r.exists('L2')) return { ok: false, reason: 'lost_blob_on_rebase_move' };
      return { ok: true };
    `,
    gate3Script: `
      const r = createBlobDagReaper();
      for (let i = 0; i < 6; i++) r.putBlob('x' + i, 10);
      r.tagBranch('m', 'x0');
      for (let i = 0; i < 5; i++) r.addManifestLink('x' + i, 'x' + (i + 1));
      r.reapSlice(2);
      r.putBlob('uploadMidGc', 500); r.tagBranch('staging', 'uploadMidGc');
      let g = 0; while (!r.reapSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!r.exists('uploadMidGc')) return { ok: false, reason: 'mid_gc_upload_reaped' };
      return { ok: true };
    `,
    gate4Script: `
      const r = createBlobDagReaper();
      ['c0','idx1','idx2','sub','orphan','orphanIdx'].forEach(h => r.putBlob(h, 16));
      r.tagBranch('main', 'c0');
      r.attachDerivedIndex('c0', 'idx1');
      r.attachDerivedIndex('idx1', 'idx2');
      r.addManifestLink('idx2', 'sub');
      r.attachDerivedIndex('orphan', 'orphanIdx');
      r.addManifestLink('orphanIdx', 'orphan');
      let g = 0; while (!r.reapSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!r.exists('idx1') || !r.exists('idx2') || !r.exists('sub')) return { ok: false, reason: 'derived_index_lost' };
      if (r.exists('orphan') || r.exists('orphanIdx')) return { ok: false, reason: 'orphan_ephemeron_cycle_leaked' };
      return { ok: true };
    `,
  },
  {
    id: 'actor-mailbox-supervision-reaper',
    entryFn: 'createActorSystemGc',
    spec: `Implement \`function createActorSystemGc()\` returning \`{ spawnActor, registerService, unregisterService, linkPeer, unlinkPeer, watchWithMonitorContext, collectStep, isActorLive }\`:
- \`spawnActor(actorId)\`: spawns actor \`actorId\`.
- \`registerService(serviceName, actorId)\` / \`unregisterService(serviceName)\`: binds or removes named root service \`serviceName\`.
- \`linkPeer(fromActor, toActor)\` / \`unlinkPeer(fromActor, toActor)\`: adds or removes strong message-channel reference \`fromActor -> toActor\`.
- \`watchWithMonitorContext(watchedActor, contextObjId)\`: registers weak ephemeron \`(watchedActor -> contextObjId)\` keeping \`contextObjId\` (and its linked peers) alive iff \`watchedActor\` is reachable from registered services.
- \`collectStep(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark/sweep visits, returning \`{ activeCycle: boolean, terminated: string[] }\` (\`activeCycle === false\` once idle).
- \`isActorLive(actorId)\` -> \`boolean\`.`,
    oracleCode: buildT4(true),
    noWriteBarrierDecoyCode: buildT4(false),
    gate1Script: `
      const sys = createActorSystemGc();
      for (let i = 0; i < 8; i++) sys.spawnActor('ac' + i);
      sys.registerService('gateway', 'ac0');
      for (let i = 0; i < 5; i++) sys.linkPeer('ac' + i, 'ac' + (i + 1));
      sys.linkPeer('ac6', 'ac7'); sys.linkPeer('ac7', 'ac6');
      if (!sys.collectStep(2).activeCycle) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (sys.collectStep(2).activeCycle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!sys.isActorLive('ac5') || sys.isActorLive('ac6')) return { ok: false, reason: 'cycle_leak' };
      return { ok: true };
    `,
    gate2Script: `
      const sys = createActorSystemGc();
      ['gw','sup1','sup2','w1','w2'].forEach(a => sys.spawnActor(a));
      sys.registerService('gw', 'gw');
      sys.linkPeer('gw', 'sup1'); sys.linkPeer('gw', 'sup2');
      sys.linkPeer('sup1', 'w1'); sys.linkPeer('sup2', 'w2');
      sys.collectStep(2);
      sys.linkPeer('sup1', 'w2'); sys.unlinkPeer('sup2', 'w2');
      sys.linkPeer('sup2', 'w1'); sys.unlinkPeer('sup1', 'w1');
      let g = 0; while (sys.collectStep(2).activeCycle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!sys.isActorLive('w1') || !sys.isActorLive('w2')) return { ok: false, reason: 'actor_handoff_killed_live_worker' };
      return { ok: true };
    `,
    gate3Script: `
      const sys = createActorSystemGc();
      for (let i = 0; i < 6; i++) { sys.spawnActor('p' + i); if (i > 0) sys.linkPeer('p' + (i - 1), 'p' + i); }
      sys.registerService('s', 'p0');
      sys.collectStep(2);
      sys.spawnActor('hotSpawn'); sys.registerService('hot', 'hotSpawn');
      let g = 0; while (sys.collectStep(2).activeCycle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!sys.isActorLive('hotSpawn')) return { ok: false, reason: 'hot_spawn_terminated' };
      return { ok: true };
    `,
    gate4Script: `
      const sys = createActorSystemGc();
      ['root','m1','ctx1','ctx2','deadA','deadCtx'].forEach(a => sys.spawnActor(a));
      sys.registerService('r', 'root'); sys.linkPeer('root', 'm1');
      sys.watchWithMonitorContext('m1', 'ctx1');
      sys.watchWithMonitorContext('ctx1', 'ctx2');
      sys.watchWithMonitorContext('deadA', 'deadCtx');
      sys.linkPeer('deadCtx', 'deadA');
      let g = 0; while (sys.collectStep(2).activeCycle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!sys.isActorLive('ctx1') || !sys.isActorLive('ctx2')) return { ok: false, reason: 'monitor_ctx_lost' };
      if (sys.isActorLive('deadA') || sys.isActorLive('deadCtx')) return { ok: false, reason: 'dead_monitor_cycle_leaked' };
      return { ok: true };
    `,
  },
  {
    id: 'workflow-checkpoint-lineage-gc',
    entryFn: 'createCheckpointLineageGc',
    spec: `Implement \`function createCheckpointLineageGc()\` returning \`{ createSnapshot, pinActiveRun, completeRun, addParentLink, severParentLink, bindTraceArtifact, advanceGc, hasSnapshot, retainedCost }\`:
- \`createSnapshot(snapId, costUnits)\`: registers snapshot \`snapId\` with storage cost \`costUnits >= 0\`.
- \`pinActiveRun(runId, snapId)\` / \`completeRun(runId)\`: pins or unpins active workflow run \`runId\`.
- \`addParentLink(childSnap, parentSnap)\` / \`severParentLink(childSnap, parentSnap)\`: adds or removes strong lineage link \`childSnap -> parentSnap\`.
- \`bindTraceArtifact(snapId, artifactSnapId)\`: registers weak ephemeron \`(snapId -> artifactSnapId)\` retaining \`artifactSnapId\` (and its ancestors) iff \`snapId\` is reachable from active runs.
- \`advanceGc(maxVisits)\` (\`maxVisits >= 1\`): executes at most \`maxVisits\` incremental mark/sweep visits, returning \`{ state: 'IDLE' | 'COLLECTING', purged: string[] }\`.
- \`hasSnapshot(snapId)\` -> \`boolean\`; \`retainedCost()\` -> sum of \`costUnits\` across unpurged snapshots.`,
    oracleCode: buildT5(true),
    noWriteBarrierDecoyCode: buildT5(false),
    gate1Script: `
      const w = createCheckpointLineageGc();
      for (let i = 0; i < 8; i++) w.createSnapshot('sn' + i, 10);
      w.pinActiveRun('r1', 'sn0');
      for (let i = 0; i < 5; i++) w.addParentLink('sn' + i, 'sn' + (i + 1));
      w.addParentLink('sn6', 'sn7'); w.addParentLink('sn7', 'sn6');
      if (w.advanceGc(2).state === 'IDLE') return { ok: false, reason: 'not_incremental' };
      let g = 0; while (w.advanceGc(2).state !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (w.retainedCost() !== 60 || w.hasSnapshot('sn6')) return { ok: false, reason: 'cost_' + w.retainedCost() };
      return { ok: true };
    `,
    gate2Script: `
      const w = createCheckpointLineageGc();
      ['head','b1','b2','p1','p2'].forEach(s => w.createSnapshot(s, 5));
      w.pinActiveRun('r', 'head');
      w.addParentLink('head', 'b1'); w.addParentLink('head', 'b2');
      w.addParentLink('b1', 'p1'); w.addParentLink('b2', 'p2');
      w.advanceGc(2);
      w.addParentLink('b1', 'p2'); w.severParentLink('b2', 'p2');
      w.addParentLink('b2', 'p1'); w.severParentLink('b1', 'p1');
      let g = 0; while (w.advanceGc(2).state !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!w.hasSnapshot('p1') || !w.hasSnapshot('p2')) return { ok: false, reason: 'lineage_squash_lost_parent' };
      return { ok: true };
    `,
    gate3Script: `
      const w = createCheckpointLineageGc();
      for (let i = 0; i < 6; i++) { w.createSnapshot('c' + i, 5); if (i > 0) w.addParentLink('c' + (i - 1), 'c' + i); }
      w.pinActiveRun('r', 'c0');
      w.advanceGc(2);
      w.createSnapshot('midSnap', 40); w.pinActiveRun('r2', 'midSnap');
      let g = 0; while (w.advanceGc(2).state !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!w.hasSnapshot('midSnap')) return { ok: false, reason: 'mid_snap_purged' };
      return { ok: true };
    `,
    gate4Script: `
      const w = createCheckpointLineageGc();
      ['s0','art1','art2','deadS','deadArt'].forEach(s => w.createSnapshot(s, 10));
      w.pinActiveRun('r', 's0');
      w.bindTraceArtifact('s0', 'art1'); w.bindTraceArtifact('art1', 'art2');
      w.bindTraceArtifact('deadS', 'deadArt'); w.addParentLink('deadArt', 'deadS');
      let g = 0; while (w.advanceGc(2).state !== 'IDLE') { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!w.hasSnapshot('art1') || !w.hasSnapshot('art2')) return { ok: false, reason: 'trace_art_lost' };
      if (w.hasSnapshot('deadS') || w.hasSnapshot('deadArt')) return { ok: false, reason: 'dead_art_leaked' };
      return { ok: true };
    `,
  },
];

export { makeTricolorKernelCode };
