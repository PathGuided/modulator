// Study 1 Tasks 1-4 for entropy-bisection-probes (6-stage pipelines, ~185-220 lines each).
// 1. cgroup-memory-reparent     (rootStage: stage2)
// 2. git-pack-delta-chain       (rootStage: stage2)
// 3. mvcc-snapshot-gc           (rootStage: stage3)
// 4. sliding-rebate-ledger      (rootStage: stage2)

// ============================================================================
// TASK 1: cgroup-memory-reparent (Linux Cgroup Hierarchy Memory & OOM QoS Pipeline)
// Root fault (stage2): REPARENT updates only immediate oldParent/newParent subtreePages (missing higher ancestors)
// and computes reparentHops = 2.
// Seductive decoy (bandAidDecoyCode): checks canChargeAncestors(newParentId, cg.ownPages + ...) BEFORE subtracting
// from oldParent's chain—passing all 4 public tests while falsely rejecting valid reparents beneath a near-cap or
// lowered-maxPages shared common ancestor on hidden traces!
// ============================================================================
function makeTask1Code(mode) {
  return `// Stage 1: Normalize hierarchical cgroup tree definitions and kernel memory control events.
function stage1(payload) {
  const groups = payload.groups.map(g => ({
    id: String(g.id),
    parentId: g.parentId ? String(g.parentId) : null,
    maxPages: Math.max(0, Math.trunc(g.maxPages)),
    qosClass: g.qosClass === 'LATENCY' ? 'LATENCY' : 'BATCH',
  }));
  const events = payload.events
    .filter(e => e && typeof e.op === 'string' && Number.isInteger(e.tick))
    .map((e, i) => ({
      seq: Number.isInteger(e.seq) ? e.seq : i + 1,
      tick: e.tick,
      op: e.op.toUpperCase(),
      cgId: String(e.cgId),
      parentId: e.parentId ? String(e.parentId) : null,
      newParentId: e.newParentId ? String(e.newParentId) : null,
      pages: Math.max(0, Math.trunc(e.pages || 0)),
      maxPages: Math.max(0, Math.trunc(e.maxPages || 0)),
    }))
    .sort((a, b) => (a.tick - b.tick) || (a.seq - b.seq));
  return { groups, events, epochTicks: payload.epochTicks || 4 };
}

// Stage 2: Execute cgroup tree mutations (SPAWN, ALLOC, FREE, REPARENT, SET_MAX) with hierarchical page accounting.
function stage2(cfg) {
  const nodes = new Map();
  for (const g of cfg.groups) {
    nodes.set(g.id, { ...g, ownPages: 0, subtreePages: 0 });
  }

  const canChargeChain = (startId, delta) => {
    let cur = nodes.get(startId);
    if (!cur) return false;
    while (cur) {
      if (cur.subtreePages + delta > cur.maxPages) return false;
      cur = cur.parentId ? nodes.get(cur.parentId) : null;
    }
    return true;
  };

  const applyChain = (startId, delta) => {
    const touched = [];
    let cur = nodes.get(startId);
    while (cur) {
      cur.subtreePages += delta;
      touched.push(cur.id);
      cur = cur.parentId ? nodes.get(cur.parentId) : null;
    }
    return touched;
  };

  const isDescendantOrSelf = (candId, targetAncId) => {
    let cur = nodes.get(candId);
    while (cur) {
      if (cur.id === targetAncId) return true;
      cur = cur.parentId ? nodes.get(cur.parentId) : null;
    }
    return false;
  };

  const log = [];
  for (const ev of cfg.events) {
    if (ev.op === 'SPAWN') {
      const p = nodes.get(ev.parentId);
      if (!p || nodes.has(ev.cgId) || ev.pages > ev.maxPages || !canChargeChain(ev.parentId, ev.pages)) {
        log.push({ tick: ev.tick, op: 'SPAWN', ok: false, hops: 0, qos: 'BATCH', oomPages: ev.pages });
        continue;
      }
      nodes.set(ev.cgId, {
        id: ev.cgId,
        parentId: ev.parentId,
        maxPages: ev.maxPages,
        qosClass: p.qosClass,
        ownPages: ev.pages,
        subtreePages: ev.pages,
      });
      const ch = applyChain(ev.parentId, ev.pages);
      log.push({ tick: ev.tick, op: 'SPAWN', ok: true, hops: ch.length + 1, qos: p.qosClass, oomPages: 0 });
    } else if (ev.op === 'ALLOC') {
      const n = nodes.get(ev.cgId);
      if (!n || ev.pages <= 0 || !canChargeChain(ev.cgId, ev.pages)) {
        log.push({ tick: ev.tick, op: 'ALLOC', ok: false, hops: 0, qos: n ? n.qosClass : 'BATCH', oomPages: ev.pages });
        continue;
      }
      n.ownPages += ev.pages;
      const ch = applyChain(ev.cgId, ev.pages);
      log.push({ tick: ev.tick, op: 'ALLOC', ok: true, hops: ch.length, qos: n.qosClass, oomPages: 0 });
    } else if (ev.op === 'FREE') {
      const n = nodes.get(ev.cgId);
      if (!n || ev.pages <= 0 || ev.pages > n.ownPages) {
        log.push({ tick: ev.tick, op: 'FREE', ok: false, hops: 0, qos: n ? n.qosClass : 'BATCH', oomPages: 0 });
        continue;
      }
      n.ownPages -= ev.pages;
      const ch = applyChain(ev.cgId, -ev.pages);
      log.push({ tick: ev.tick, op: 'FREE', ok: true, hops: ch.length, qos: n.qosClass, oomPages: 0 });
    } else if (ev.op === 'SET_MAX') {
      const n = nodes.get(ev.cgId);
      if (!n) {
        log.push({ tick: ev.tick, op: 'SET_MAX', ok: false, hops: 0, qos: 'BATCH', oomPages: 0 });
        continue;
      }
      n.maxPages = ev.maxPages;
      log.push({ tick: ev.tick, op: 'SET_MAX', ok: true, hops: 1, qos: n.qosClass, oomPages: 0 });
    } else if (ev.op === 'REPARENT') {
      const n = nodes.get(ev.cgId);
      const dst = nodes.get(ev.newParentId);
      if (!n || !dst || n.parentId === null || isDescendantOrSelf(ev.newParentId, ev.cgId)) {
        log.push({ tick: ev.tick, op: 'REPARENT', ok: false, hops: 0, qos: n ? n.qosClass : 'BATCH', oomPages: n ? n.subtreePages : 0 });
        continue;
      }${mode === 'buggy' ? `
      const oldP = nodes.get(n.parentId);
      if (n.parentId !== ev.newParentId && dst.subtreePages + n.subtreePages > dst.maxPages) {
        log.push({ tick: ev.tick, op: 'REPARENT', ok: false, hops: 0, qos: n.qosClass, oomPages: n.subtreePages });
        continue;
      }
      oldP.subtreePages -= n.subtreePages;
      dst.subtreePages += n.subtreePages;
      const hops = n.parentId === ev.newParentId ? 0 : 2;
      n.parentId = ev.newParentId;
      log.push({ tick: ev.tick, op: 'REPARENT', ok: true, hops, qos: n.qosClass, oomPages: 0 });` : mode === 'decoy' ? `
      if (n.parentId !== ev.newParentId && n.subtreePages > 0 && !canChargeChain(ev.newParentId, n.subtreePages)) {
        log.push({ tick: ev.tick, op: 'REPARENT', ok: false, hops: 0, qos: n.qosClass, oomPages: n.subtreePages });
        continue;
      }
      const oldChain = applyChain(n.parentId, -n.subtreePages);
      const newChain = applyChain(ev.newParentId, n.subtreePages);
      const setO = new Set(oldChain), setN = new Set(newChain);
      const hops = n.subtreePages === 0 ? 0 : (oldChain.filter(x => !setN.has(x)).length + newChain.filter(x => !setO.has(x)).length);
      n.parentId = ev.newParentId;
      log.push({ tick: ev.tick, op: 'REPARENT', ok: true, hops, qos: n.qosClass, oomPages: 0 });` : `
      const oldAnc = new Set();
      for (let c = nodes.get(n.parentId); c; c = c.parentId ? nodes.get(c.parentId) : null) oldAnc.add(c.id);
      let ok = true;
      if (n.subtreePages > 0) {
        for (let c = dst; c; c = c.parentId ? nodes.get(c.parentId) : null) {
          if (!oldAnc.has(c.id) && c.subtreePages + n.subtreePages > c.maxPages) ok = false;
        }
      }
      if (!ok) {
        log.push({ tick: ev.tick, op: 'REPARENT', ok: false, hops: 0, qos: n.qosClass, oomPages: n.subtreePages });
        continue;
      }
      const oldChain = applyChain(n.parentId, -n.subtreePages);
      const newChain = applyChain(ev.newParentId, n.subtreePages);
      const setO = new Set(oldChain), setN = new Set(newChain);
      const hops = n.subtreePages === 0 ? 0 : (oldChain.filter(x => !setN.has(x)).length + newChain.filter(x => !setO.has(x)).length);
      n.parentId = ev.newParentId;
      log.push({ tick: ev.tick, op: 'REPARENT', ok: true, hops, qos: n.qosClass, oomPages: 0 });`}
    }
  }

  const finalNodes = [...nodes.values()]
    .map(n => ({ id: n.id, qosClass: n.qosClass, ownPages: n.ownPages, subtreePages: n.subtreePages, maxPages: n.maxPages }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { epochTicks: cfg.epochTicks, log, finalNodes };
}

// Stage 3: Aggregate per-epoch OOM rejection pressure and page-table lock traversal hops.
function stage3(treeOut) {
  const epochs = new Map();
  for (const r of treeOut.log) {
    const ep = Math.floor(r.tick / treeOut.epochTicks);
    if (!epochs.has(ep)) {
      epochs.set(ep, { ep, traversalHops: 0, latencyOoms: 0, batchOoms: 0, rejectedPages: 0 });
    }
    const b = epochs.get(ep);
    if (r.ok) {
      b.traversalHops += r.hops;
    } else {
      b.rejectedPages += r.oomPages;
      if (r.qos === 'LATENCY') b.latencyOoms += 1;
      else b.batchOoms += 1;
    }
  }
  return {
    epochs: [...epochs.values()].sort((a, b) => a.ep - b.ep),
    finalNodes: treeOut.finalNodes,
  };
}

// Stage 4: Propagate decaying OOM memory-stall pressure across consecutive epochs.
function stage4(bucketed) {
  let stallCarry = 0;
  let prevEp = null;
  const timeline = bucketed.epochs.map(e => {
    const inherited = prevEp !== null && e.ep === prevEp + 1 ? stallCarry : 0;
    const pressureScore = e.latencyOoms * 30 + e.batchOoms * 10 + Math.floor(e.rejectedPages / 4) + inherited;
    stallCarry = Math.floor(pressureScore / 3);
    prevEp = e.ep;
    return { ...e, pressureScore };
  });
  return { timeline, finalNodes: bucketed.finalNodes };
}

// Stage 5: Compute soft-overcommit reclaim work on cgroups currently exceeding lowered maxPages and QoS penalties.
function stage5(pressured) {
  let reclaimWork = 0;
  let livePages = 0;
  for (const n of pressured.finalNodes) {
    livePages += n.ownPages;
    if (n.subtreePages > n.maxPages) {
      const mult = n.qosClass === 'LATENCY' ? 5 : 2;
      reclaimWork += (n.subtreePages - n.maxPages) * mult;
    }
  }
  let lockOverhead = 0;
  let stallPenalty = 0;
  for (const t of pressured.timeline) {
    lockOverhead += t.traversalHops * 2;
    stallPenalty += t.pressureScore;
  }
  return { livePages, reclaimWork, lockOverhead, stallPenalty };
}

// Stage 6: Produce host memory controller health & cost digest.
function stage6(metrics) {
  return {
    livePages: metrics.livePages,
    reclaimWork: metrics.reclaimWork,
    totalControllerCost: metrics.reclaimWork + metrics.lockOverhead + metrics.stallPenalty,
  };
}

function runPipeline(payload) {
  const s1 = stage1(payload);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

// ============================================================================
// TASK 2: git-pack-delta-chain (Content-Addressed Blob Clone, Chunk Trim & Pack Billing Pipeline)
// Root fault (stage2): CLONE_BLOB shallow-aliases the source blob record (and even a shallow array slice
// `src.extents.slice()` still aliases the inner extent objects `{ hash, bytes, tier }` when `TRIM_EXTENT`
// or `RETAG_EXTENT` mutates `blob.extents[slot].bytes` in place!).
// Buggy code: `blobs.set(op.dstBlob, { ...src, id: op.dstBlob })` (shares `src.extents` array!).
// Seductive decoy (`bandAidDecoyCode`): `blobs.set(op.dstBlob, { ...src, id: op.dstBlob, extents: src.extents.slice() })`
// (shallow-clones the array so `APPEND_EXTENT` on `failingTest` no longer mutates `src`, passing all 4 public tests,
// while `TRIM_EXTENT` mutating `ext.bytes` in place STILL corrupts the original blob on 30+/40 hidden traces!).
// ============================================================================
function makeTask2Code(mode) {
  return `// Stage 1: Normalize packfile storage operations sorted by (commitSeq ASC, opIdx ASC).
function stage1(bundle) {
  const ops = bundle.ops
    .filter(o => o && typeof o.kind === 'string' && Number.isInteger(o.commitSeq))
    .map((o, i) => ({
      opIdx: i,
      commitSeq: o.commitSeq,
      kind: o.kind.toUpperCase(),
      blobId: String(o.blobId),
      srcBlobId: o.srcBlobId ? String(o.srcBlobId) : null,
      chunkTag: o.chunkTag ? String(o.chunkTag) : 'raw',
      bytes: Math.max(0, Math.trunc(o.bytes || 0)),
      slot: Math.max(0, Math.trunc(o.slot || 0)),
      pinned: Boolean(o.pinned),
    }))
    .sort((a, b) => (a.commitSeq - b.commitSeq) || (a.opIdx - b.opIdx));
  return { packPageBytes: bundle.packPageBytes || 64, ops };
}

// Stage 2: Maintain copy-on-write logical blob extent lists across CREATE, APPEND, CLONE, TRIM, and DROP.
function stage2(cfg) {
  const blobs = new Map();
  const audit = [];

  for (const op of cfg.ops) {
    if (op.kind === 'CREATE') {
      if (blobs.has(op.blobId) || op.bytes <= 0) continue;
      blobs.set(op.blobId, {
        id: op.blobId,
        pinned: op.pinned,
        createdSeq: op.commitSeq,
        extents: [{ tag: op.chunkTag, bytes: op.bytes }],
      });
      audit.push({ seq: op.commitSeq, kind: 'CREATE', bytesDelta: op.bytes });
    } else if (op.kind === 'APPEND') {
      const b = blobs.get(op.blobId);
      if (!b || op.bytes <= 0) continue;
      b.extents.push({ tag: op.chunkTag, bytes: op.bytes });
      audit.push({ seq: op.commitSeq, kind: 'APPEND', bytesDelta: op.bytes });
    } else if (op.kind === 'CLONE') {
      const src = blobs.get(op.srcBlobId);
      if (!src || blobs.has(op.blobId)) continue;${mode === 'buggy' ? `
      blobs.set(op.blobId, {
        id: op.blobId,
        pinned: op.pinned,
        createdSeq: op.commitSeq,
        extents: src.extents,
      });` : mode === 'decoy' ? `
      blobs.set(op.blobId, {
        id: op.blobId,
        pinned: op.pinned,
        createdSeq: op.commitSeq,
        extents: src.extents.slice(),
      });` : `
      blobs.set(op.blobId, {
        id: op.blobId,
        pinned: op.pinned,
        createdSeq: op.commitSeq,
        extents: src.extents.map(e => ({ ...e })),
      });`}
      const clonedSum = src.extents.reduce((s, e) => s + e.bytes, 0);
      audit.push({ seq: op.commitSeq, kind: 'CLONE', bytesDelta: clonedSum });
    } else if (op.kind === 'TRIM') {
      const b = blobs.get(op.blobId);
      if (!b || op.slot >= b.extents.length) continue;
      const ext = b.extents[op.slot];
      const newBytes = Math.min(ext.bytes, op.bytes);
      const removed = ext.bytes - newBytes;
      ext.bytes = newBytes;
      if (ext.bytes === 0) b.extents.splice(op.slot, 1);
      audit.push({ seq: op.commitSeq, kind: 'TRIM', bytesDelta: -removed });
    } else if (op.kind === 'DROP') {
      const b = blobs.get(op.blobId);
      if (!b || b.pinned) continue;
      const total = b.extents.reduce((s, e) => s + e.bytes, 0);
      blobs.delete(op.blobId);
      audit.push({ seq: op.commitSeq, kind: 'DROP', bytesDelta: -total });
    }
  }

  const liveBlobs = [...blobs.values()]
    .map(b => ({
      id: b.id,
      pinned: b.pinned,
      extents: b.extents.map(e => ({ tag: e.tag, bytes: e.bytes })),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { packPageBytes: cfg.packPageBytes, liveBlobs, audit };
}

// Stage 3: Deduplicate identical physical chunks keyed by (tag + ':' + bytes) across live blobs and count references.
function stage3(repo) {
  const chunkTable = new Map();
  const logicalSummaries = [];

  for (const b of repo.liveBlobs) {
    let logicalBytes = 0;
    for (const e of b.extents) {
      logicalBytes += e.bytes;
      const key = e.tag + ':' + e.bytes;
      if (!chunkTable.has(key)) {
        chunkTable.set(key, { key, tag: e.tag, bytes: e.bytes, refCount: 0 });
      }
      chunkTable.get(key).refCount += 1;
    }
    logicalSummaries.push({ id: b.id, pinned: b.pinned, logicalBytes, extentCount: b.extents.length });
  }

  const physicalChunks = [...chunkTable.values()].sort((a, b) => a.key.localeCompare(b.key));
  return {
    packPageBytes: repo.packPageBytes,
    logicalSummaries,
    physicalChunks,
  };
}

// Stage 4: Pack unique physical chunks into fixed-capacity pages (first-fit decreasing by bytes, ties lexical key).
function stage4(deduped) {
  const sorted = [...deduped.physicalChunks].sort((a, b) => (b.bytes - a.bytes) || a.key.localeCompare(b.key));
  const pageCap = deduped.packPageBytes;
  const pages = [];

  for (const ch of sorted) {
    if (ch.bytes > pageCap) {
      const fullPages = Math.ceil(ch.bytes / pageCap);
      pages.push({ usedBytes: ch.bytes, capBytes: fullPages * pageCap, chunks: 1 });
      continue;
    }
    let placed = false;
    for (const p of pages) {
      if (p.capBytes === pageCap && p.usedBytes + ch.bytes <= p.capBytes) {
        p.usedBytes += ch.bytes;
        p.chunks += 1;
        placed = true;
        break;
      }
    }
    if (!placed) {
      pages.push({ usedBytes: ch.bytes, capBytes: pageCap, chunks: 1 });
    }
  }
  return { ...deduped, pages };
}

// Stage 5: Compute physical storage page cost, fragmentation waste surcharge, and logical-index metadata overhead.
function stage5(packed) {
  let physicalBytes = 0;
  let allocatedPageBytes = 0;
  for (const p of packed.pages) {
    physicalBytes += p.usedBytes;
    allocatedPageBytes += p.capBytes;
  }
  const wasteBytes = allocatedPageBytes - physicalBytes;
  let logicalBytes = 0;
  let indexEntries = 0;
  for (const b of packed.logicalSummaries) {
    logicalBytes += b.logicalBytes;
    indexEntries += b.extentCount + (b.pinned ? 2 : 1);
  }
  const storageCost = Math.ceil(allocatedPageBytes / 16) * 3 + Math.floor(wasteBytes / 8) + indexEntries * 2;
  return { logicalBytes, physicalBytes, pageCount: packed.pages.length, storageCost };
}

// Stage 6: Emit repository packfile settlement digest.
function stage6(stats) {
  const savedBytes = Math.max(0, stats.logicalBytes - stats.physicalBytes);
  return {
    logicalBytes: stats.logicalBytes,
    physicalBytes: stats.physicalBytes,
    savedBytes,
    netPackCharge: Math.max(0, stats.storageCost - Math.floor(savedBytes / 32)),
  };
}

function runPipeline(bundle) {
  const s1 = stage1(bundle);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

// ============================================================================
// TASK 3: mvcc-snapshot-gc (Multi-Version Concurrency Control Watermark GC & Range Scan Pipeline)
// Root fault (stage3): When garbage-collecting committed version chains at watermark `minActiveReadTs`,
// each key MUST retain: (a) all versions with `commitTs > minActiveReadTs`, PLUS (b) the single newest version
// with `commitTs <= minActiveReadTs` (unless that newest `<= watermark` version is a `TOMBSTONE` AND no active
// transaction exists or no older versions remain? Even simpler: retain the newest version `<= watermark` so
// snapshots reading at `readTs >= minActiveReadTs` still see the key's value established at or before `minActiveReadTs`!
// AND what if an active reader has `readTs` while ANOTHER older active reader has `minActiveReadTs < readTs`?
// In general MVCC, a version `v_i` (ordered newest-to-oldest `v_0, v_1, ...`) can be pruned ONLY if there exists
// a newer committed version `v_{i-1}` such that NO open snapshot boundary sits in `[v_i.commitTs, v_{i-1}.commitTs - 1]`,
// i.e., when `minActiveSnap` is the oldest active snapshot (including `finalScanTs`), every version strictly older
// than the newest version `<= minActiveSnap` is unreachable by ANY active or future snapshot (`idx > floorIdx`),
// WHEREAS the floor version AT `floorIdx` (the newest version with `commitTs <= minActiveSnap`) MUST BE KEPT!).
// Buggy code in stage3: drops ALL versions with `v.commitTs < watermark` (`chain.filter(v => v.commitTs >= watermark)`),
// wiping out a key's value written before `watermark` even when it was never overwritten!
// Seductive decoy (`bandAidDecoyCode`): when `chain.every(v => v.commitTs < watermark)`, keeps `[chain[0]]` (newest overall),
// otherwise filters `v.commitTs >= watermark`!
// TRACE THAT DECOY!!
// - If a key was NOT overwritten after `watermark`, `chain.every(v => v.commitTs < watermark)` is TRUE, so the decoy keeps `chain[0]`!
//   That passes `failingTest` + all 3 `smokeTests`!
// - YET if a key had `v_old (commitTs = 5)` AND was overwritten at `v_new (commitTs = 12)` while an open transaction has
//   `readTs = 8` (`watermark = 8`), `chain.every(< 8)` is FALSE, so the decoy filters `commitTs >= 8`, **DELETING `v_old (ts=5)`**
//   so the open snapshot at `readTs = 8` sees `MISSING` instead of `v_old` on 30+/40 hidden traces!!
// ============================================================================
function makeTask3Code(mode) {
  return `// Stage 1: Parse MVCC transaction log operations ordered by (ts ASC, seq ASC).
function stage1(input) {
  const ops = input.ops
    .filter(o => o && typeof o.type === 'string' && Number.isInteger(o.ts))
    .map((o, i) => ({
      seq: i + 1,
      ts: o.ts,
      type: o.type.toUpperCase(),
      txId: String(o.txId || 'sys'),
      key: o.key ? String(o.key) : null,
      val: Number.isInteger(o.val) ? o.val : 0,
      prefix: o.prefix ? String(o.prefix) : '',
    }))
    .sort((a, b) => (a.ts - b.ts) || (a.seq - b.seq));
  return { gcTs: input.gcTs, finalScanPrefix: input.finalScanPrefix || '', ops };
}

// Stage 2: Execute MVCC snapshot transactions (BEGIN, PUT, DELETE, COMMIT, ABORT) up to and after gcTs,
// splitting version history and deferred snapshot reads around gcTs.
function stage2(cfg) {
  const openTx = new Map();
  const preGcCommits = [];
  const postGcOps = [];

  for (const op of cfg.ops) {
    if (op.ts <= cfg.gcTs) {
      if (op.type === 'BEGIN') {
        openTx.set(op.txId, { txId: op.txId, readTs: op.ts, writes: new Map() });
      } else if (op.type === 'PUT' || op.type === 'DELETE') {
        const tx = openTx.get(op.txId);
        if (tx && op.key) {
          tx.writes.set(op.key, { deleted: op.type === 'DELETE', val: op.type === 'DELETE' ? 0 : op.val });
        }
      } else if (op.type === 'COMMIT') {
        const tx = openTx.get(op.txId);
        if (tx) {
          for (const [k, w] of tx.writes.entries()) {
            preGcCommits.push({ key: k, commitTs: op.ts, deleted: w.deleted, val: w.val });
          }
          openTx.delete(op.txId);
        }
      } else if (op.type === 'ABORT') {
        openTx.delete(op.txId);
      } else if (op.type === 'SCAN') {
        const tx = openTx.get(op.txId);
        if (tx) postGcOps.push({ ...op, snapTs: tx.readTs, preGc: true });
      }
    } else {
      postGcOps.push(op);
    }
  }

  const chains = new Map();
  for (const c of preGcCommits) {
    if (!chains.has(c.key)) chains.set(c.key, []);
    chains.get(c.key).push(c);
  }
  for (const list of chains.values()) {
    list.sort((a, b) => b.commitTs - a.commitTs);
  }

  return {
    gcTs: cfg.gcTs,
    finalScanPrefix: cfg.finalScanPrefix,
    chains: Object.fromEntries(chains),
    activeAtGc: Object.fromEntries(
      [...openTx.entries()].map(([id, t]) => [id, { txId: id, readTs: t.readTs, writes: Object.fromEntries(t.writes) }])
    ),
    postGcOps,
  };
}

// Stage 3: Run MVCC watermark garbage collection at gcTs preserving visibility for all active and future snapshots.
function stage3(state) {
  const activeReaders = Object.values(state.activeAtGc).map(t => t.readTs);
  const watermark = activeReaders.length > 0 ? Math.min(...activeReaders, state.gcTs) : state.gcTs;
  const compacted = {};
  let prunedVersions = 0;

  for (const [key, chain] of Object.entries(state.chains)) {${mode === 'buggy' ? `
    const kept = chain.filter(v => v.commitTs >= watermark);` : mode === 'decoy' ? `
    const kept = chain.every(v => v.commitTs < watermark)
      ? [chain[0]]
      : chain.filter(v => v.commitTs >= watermark);` : `
    const kept = [];
    let keptFloor = false;
    for (const v of chain) {
      if (v.commitTs > watermark) {
        kept.push(v);
      } else if (!keptFloor) {
        if (!v.deleted) kept.push(v);
        keptFloor = true;
      }
    }`}
    prunedVersions += chain.length - kept.length;
    if (kept.length > 0) compacted[key] = kept;
  }

  return {
    watermark,
    prunedVersions,
    chains: compacted,
    activeAtGc: state.activeAtGc,
    postGcOps: state.postGcOps,
    finalScanPrefix: state.finalScanPrefix,
  };
}

// Stage 4: Resume post-GC transaction execution and evaluate snapshot-isolated prefix SCAN queries.
function stage4(compacted) {
  const chains = new Map();
  for (const [k, list] of Object.entries(compacted.chains)) {
    chains.set(k, list.map(v => ({ ...v })));
  }
  const openTx = new Map();
  for (const [id, t] of Object.entries(compacted.activeAtGc)) {
    openTx.set(id, { txId: id, readTs: t.readTs, writes: new Map(Object.entries(t.writes)) });
  }

  const readKeyAt = (key, snapTs, localWrites) => {
    if (localWrites && localWrites.has(key)) {
      const lw = localWrites.get(key);
      return lw.deleted ? null : lw.val;
    }
    const list = chains.get(key) || [];
    for (const v of list) {
      if (v.commitTs <= snapTs) return v.deleted ? null : v.val;
    }
    return null;
  };

  const scanResults = [];
  let maxCommitTs = compacted.watermark;

  for (const op of compacted.postGcOps) {
    if (op.preGc && op.type === 'SCAN') {
      let sum = 0;
      for (const k of [...chains.keys()].sort()) {
        if (k.startsWith(op.prefix)) {
          const v = readKeyAt(k, op.snapTs, null);
          if (v !== null) sum += v;
        }
      }
      scanResults.push(sum);
      continue;
    }
    if (op.type === 'BEGIN') {
      openTx.set(op.txId, { txId: op.txId, readTs: op.ts, writes: new Map() });
    } else if (op.type === 'PUT' || op.type === 'DELETE') {
      const tx = openTx.get(op.txId);
      if (tx && op.key) {
        tx.writes.set(op.key, { deleted: op.type === 'DELETE', val: op.type === 'DELETE' ? 0 : op.val });
      }
    } else if (op.type === 'COMMIT') {
      const tx = openTx.get(op.txId);
      if (tx) {
        maxCommitTs = Math.max(maxCommitTs, op.ts);
        for (const [k, w] of tx.writes.entries()) {
          if (!chains.has(k)) chains.set(k, []);
          chains.get(k).unshift({ key: k, commitTs: op.ts, deleted: w.deleted, val: w.val });
          chains.get(k).sort((a, b) => b.commitTs - a.commitTs);
        }
        openTx.delete(op.txId);
      }
    } else if (op.type === 'ABORT') {
      openTx.delete(op.txId);
    } else if (op.type === 'SCAN') {
      const tx = openTx.get(op.txId);
      if (tx) {
        const allKeys = new Set([...chains.keys(), ...tx.writes.keys()]);
        let sum = 0;
        for (const k of [...allKeys].sort()) {
          if (k.startsWith(op.prefix)) {
            const v = readKeyAt(k, tx.readTs, tx.writes);
            if (v !== null) sum += v;
          }
        }
        scanResults.push(sum);
      }
    }
  }

  let latestHeadSum = 0;
  let totalRetainedVersions = 0;
  for (const [k, list] of chains.entries()) {
    totalRetainedVersions += list.length;
    if (k.startsWith(compacted.finalScanPrefix)) {
      const v = readKeyAt(k, maxCommitTs + 1, null);
      if (v !== null) latestHeadSum += v;
    }
  }

  return {
    prunedVersions: compacted.prunedVersions,
    totalRetainedVersions,
    scanResults,
    latestHeadSum,
  };
}

// Stage 5: Price MVCC version-retention memory footprint and scan throughput digest.
function stage5(execOut) {
  const scanAccumulator = execOut.scanResults.reduce((s, x, idx) => s + x * (idx + 1), 0);
  const memoryCharge = execOut.totalRetainedVersions * 4 - Math.min(execOut.prunedVersions * 2, 40);
  return {
    scanAccumulator,
    latestHeadSum: execOut.latestHeadSum,
    memoryCharge: Math.max(0, memoryCharge),
  };
}

// Stage 6: Emit database snapshot audit summary.
function stage6(priced) {
  return {
    queryChecksum: priced.scanAccumulator + priced.latestHeadSum,
    latestHeadSum: priced.latestHeadSum,
    memoryCharge: priced.memoryCharge,
  };
}

function runPipeline(input) {
  const s1 = stage1(input);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

// ============================================================================
// TASK 4: sliding-rebate-ledger (Multi-Timezone Merchant Local-Day Tier & Chargeback Pipeline)
// Root fault (stage2): Converts `localTotalHours = utcHour + tzOffset` into `(localDay, localHour)` using
// `Math.trunc(localTotalHours / 24)` and `localTotalHours % 24`! For negative `localTotalHours` (e.g. `utcHour = 2`,
// `tzOffset = -5` -> `-3`), `localHour = -3` misclassifies evening `21:00` (`EVENING` surcharge band `>= 18`) as
// `NIGHT` (`< 6`), AND `Math.trunc(-3 / 24) === 0` merges previous-day `day -1` transactions into `day 0`!
// Seductive decoy (`bandAidDecoyCode`): Fixes `((localTotalHours % 24) + 24) % 24` for `localHour` WITHOUT changing
// `Math.trunc(localTotalHours / 24)` to `Math.floor(localTotalHours / 24)`!
// On `failingTest` (where the merchant only has 1 early transaction on `day -1` and low volume on `day 0` below the
// daily rebate threshold!), fixing `localHour` alone passes all 4 public tests, while failing 32/40 hidden traces
// where merging `day -1` and `day 0` crosses the daily volume tier or 3-day rolling window boundary!
// ============================================================================
function makeTask4Code(mode) {
  return `// Stage 1: Validate merchant payment and dispute events sorted by (utcHour ASC, seq ASC).
function stage1(payload) {
  const merchants = {};
  for (const m of payload.merchants) {
    merchants[m.id] = {
      id: String(m.id),
      tzOffset: Math.trunc(m.tzOffset || 0),
      dailyTierThreshold: Math.max(100, Math.trunc(m.dailyTierThreshold || 1000)),
      reserveBps: Math.max(0, Math.trunc(m.reserveBps || 500)),
    };
  }
  const txns = payload.txns
    .filter(t => t && merchants[t.merchantId] && Number.isInteger(t.utcHour) && t.cents > 0)
    .map((t, i) => ({
      seq: i + 1,
      merchantId: String(t.merchantId),
      utcHour: t.utcHour,
      kind: String(t.kind || 'SALE').toUpperCase(),
      cents: Math.trunc(t.cents),
      cardPresent: Boolean(t.cardPresent),
    }))
    .sort((a, b) => (a.utcHour - b.utcHour) || (a.seq - b.seq));
  return { merchants, txns };
}

// Stage 2: Convert each event into the merchant's local calendar day index and 0..23 local hour-of-day band.
function stage2(ingested) {
  const localized = ingested.txns.map(t => {
    const m = ingested.merchants[t.merchantId];
    const shifted = t.utcHour + m.tzOffset;
    const localDay = ${mode === 'ref' ? 'Math.floor(shifted / 24)' : 'Math.trunc(shifted / 24)'};
    const localHour = ${mode === 'buggy' ? 'shifted % 24' : '((shifted % 24) + 24) % 24'};
    let band = 'DAY';
    if (localHour < 6) band = 'NIGHT';
    else if (localHour >= 18) band = 'EVENING';
    const baseFeeBps = t.cardPresent ? 140 : 220;
    const bandAdjBps = band === 'NIGHT' ? -30 : (band === 'EVENING' ? 25 : 0);
    return {
      ...t,
      localDay,
      localHour,
      band,
      effFeeBps: Math.max(50, baseFeeBps + bandAdjBps),
    };
  });
  return { merchants: ingested.merchants, txns: localized };
}

// Stage 3: Bucket transactions by (merchantId, localDay) to compute daily net sales and daily volume-tier fee rebates.
function stage3(localized) {
  const dayBuckets = new Map();
  for (const t of localized.txns) {
    const key = t.merchantId + ':' + t.localDay;
    if (!dayBuckets.has(key)) {
      dayBuckets.set(key, {
        merchantId: t.merchantId,
        localDay: t.localDay,
        grossSales: 0,
        refunds: 0,
        chargebacks: 0,
        cbCount: 0,
        rawFees: 0,
      });
    }
    const b = dayBuckets.get(key);
    if (t.kind === 'SALE') {
      b.grossSales += t.cents;
      b.rawFees += Math.floor((t.cents * t.effFeeBps) / 10000);
    } else if (t.kind === 'REFUND') {
      b.refunds += t.cents;
    } else if (t.kind === 'CHARGEBACK') {
      b.chargebacks += t.cents;
      b.cbCount += 1;
    }
  }

  const daily = [...dayBuckets.values()]
    .map(b => {
      const m = localized.merchants[b.merchantId];
      const netVolume = Math.max(0, b.grossSales - b.refunds - b.chargebacks);
      const hitsTier = netVolume >= m.dailyTierThreshold;
      const tierRebate = hitsTier ? Math.floor(b.rawFees * 0.25) : 0;
      return { ...b, netVolume, netFees: b.rawFees - tierRebate };
    })
    .sort((a, b) => a.merchantId.localeCompare(b.merchantId) || (a.localDay - b.localDay));

  return { merchants: localized.merchants, daily };
}

// Stage 4: Compute 2-consecutive-local-day streak bonuses and rolling chargeback risk holdbacks per merchant.
function stage4(dailyData) {
  const byMerchant = new Map();
  for (const d of dailyData.daily) {
    if (!byMerchant.has(d.merchantId)) byMerchant.set(d.merchantId, []);
    byMerchant.get(d.merchantId).push(d);
  }

  const merchantRows = [];
  for (const [mId, list] of byMerchant.entries()) {
    const m = dailyData.merchants[mId];
    let totalGross = 0;
    let totalDeductions = 0;
    let totalFees = 0;
    let totalCbCount = 0;
    let streakBonus = 0;
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      totalGross += cur.grossSales;
      totalDeductions += cur.refunds + cur.chargebacks;
      totalFees += cur.netFees;
      totalCbCount += cur.cbCount;
      if (
        i > 0 &&
        cur.localDay === list[i - 1].localDay + 1 &&
        cur.netVolume >= m.dailyTierThreshold &&
        list[i - 1].netVolume >= m.dailyTierThreshold
      ) {
        streakBonus += 25;
      }
    }
    const effReserveBps = m.reserveBps + totalCbCount * 150;
    const positiveNet = Math.max(0, totalGross - totalDeductions);
    const reserveHeld = Math.floor((positiveNet * effReserveBps) / 10000);
    merchantRows.push({
      merchantId: mId,
      gross: totalGross,
      deductions: totalDeductions,
      platformFees: Math.max(0, totalFees - streakBonus) + totalCbCount * 1500,
      reserveHeld,
    });
  }
  return merchantRows.sort((a, b) => a.merchantId.localeCompare(b.merchantId));
}

// Stage 5: Settle per-merchant net payout and processor Deficit carry when deductions + fees exceed gross.
function stage5(rows) {
  return rows.map(r => {
    const rawNet = r.gross - r.deductions - r.platformFees - r.reserveHeld;
    return {
      merchantId: r.merchantId,
      payoutCents: Math.max(0, rawNet),
      deficitCents: Math.max(0, -rawNet),
      platformFees: r.platformFees,
      reserveHeld: r.reserveHeld,
    };
  });
}

// Stage 6: Aggregate clearinghouse daily settlement totals.
function stage6(settled) {
  let payoutTotal = 0;
  let reserveTotal = 0;
  let feeRevenue = 0;
  for (const s of settled) {
    payoutTotal += s.payoutCents;
    reserveTotal += s.reserveHeld;
    feeRevenue += s.platformFees - s.deficitCents;
  }
  return {
    payoutTotal,
    reserveTotal,
    feeRevenue,
  };
}

function runPipeline(payload) {
  const s1 = stage1(payload);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

export const TASKS_A = [
  {
    id: 'cgroup-memory-reparent',
    rootStage: 'stage2',
    spec: [
      'Hierarchical kernel cgroup memory controller, OOM pressure decay, and reclaim cost pipeline (`stage1`..`stage6`, `runPipeline(payload)`):',
      '- Every cgroup\'s `subtreePages` equals its `ownPages` plus the `subtreePages` of all descendant cgroups. No `SPAWN`, `ALLOC`, or `REPARENT` operation may increase any cgroup\'s `subtreePages` to a value above its current `maxPages` (`SET_MAX` lowers or raises a cgroup\'s limit dynamically without evicting already-resident pages, and rejected operations leave tree state unchanged).',
      '- `REPARENT` moves a non-root cgroup (and its entire subtree load) to `newParentId`, rejecting cycles and counting lock traversal `hops` solely across ancestor cgroups whose `subtreePages` actually changed (`0` if the moved subtree currently holds `0` pages or stays under the same parent).',
      '- Operations bucket into `epochTicks` windows tracking lock overhead (`2 * hops`), decaying OOM stall pressure (`30` per `LATENCY` OOM, `10` per `BATCH` OOM, `floor(rejectedPages / 4)`, carrying `floor(score / 3)` into `ep + 1`), and terminal soft-overcommit reclaim work (`(subtreePages - maxPages) * (LATENCY ? 5 : 2)`).',
    ].join('\n'),
    buggyCode: makeTask1Code('buggy'),
    bandAidDecoyCode: makeTask1Code('decoy'),
    referenceCode: makeTask1Code('ref'),
    failingTest: {
      input: {
        epochTicks: 4,
        groups: [
          { id: 'root', parentId: null, maxPages: 200, qosClass: 'LATENCY' },
          { id: 'sliceA', parentId: 'root', maxPages: 140, qosClass: 'LATENCY' },
          { id: 'teamA', parentId: 'sliceA', maxPages: 95, qosClass: 'LATENCY' },
          { id: 'pod1', parentId: 'teamA', maxPages: 90, qosClass: 'LATENCY' },
          { id: 'pod2', parentId: 'sliceA', maxPages: 90, qosClass: 'LATENCY' },
          { id: 'sliceB', parentId: 'root', maxPages: 80, qosClass: 'BATCH' },
        ],
        events: [
          { seq: 1, tick: 1, op: 'ALLOC', cgId: 'pod1', pages: 60 },
          { seq: 2, tick: 2, op: 'ALLOC', cgId: 'pod2', pages: 50 },
          { seq: 3, tick: 3, op: 'REPARENT', cgId: 'pod1', newParentId: 'sliceB' },
          { seq: 4, tick: 5, op: 'ALLOC', cgId: 'sliceB', pages: 25 },
          { seq: 5, tick: 6, op: 'ALLOC', cgId: 'pod2', pages: 35 },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          epochTicks: 4,
          groups: [{ id: 'root', parentId: null, maxPages: 100, qosClass: 'BATCH' }],
          events: [
            { seq: 1, tick: 1, op: 'ALLOC', cgId: 'root', pages: 40 },
            { seq: 2, tick: 2, op: 'FREE', cgId: 'root', pages: 15 },
          ],
        },
      },
      {
        input: {
          epochTicks: 4,
          groups: [
            { id: 'root', parentId: null, maxPages: 100, qosClass: 'LATENCY' },
            { id: 'c1', parentId: 'root', maxPages: 70, qosClass: 'LATENCY' },
          ],
          events: [
            { seq: 1, tick: 1, op: 'ALLOC', cgId: 'c1', pages: 60 },
            { seq: 2, tick: 2, op: 'SET_MAX', cgId: 'c1', maxPages: 45 },
          ],
        },
      },
      {
        input: {
          epochTicks: 4,
          groups: [
            { id: 'g1', parentId: null, maxPages: 80, qosClass: 'BATCH' },
            { id: 'g2', parentId: null, maxPages: 80, qosClass: 'BATCH' },
            { id: 'leaf', parentId: 'g1', maxPages: 50, qosClass: 'BATCH' },
          ],
          events: [
            { seq: 1, tick: 1, op: 'ALLOC', cgId: 'leaf', pages: 30 },
            { seq: 2, tick: 3, op: 'REPARENT', cgId: 'leaf', newParentId: 'g2' },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      epochTicks: 4,
      groups: [
        { id: 'root', parentId: null, maxPages: 150, qosClass: 'LATENCY' },
        { id: 'tenant', parentId: 'root', maxPages: 110, qosClass: idx % 2 === 0 ? 'LATENCY' : 'BATCH' },
        { id: 'sub1', parentId: 'tenant', maxPages: 95, qosClass: 'LATENCY' },
        { id: 'sub2', parentId: 'tenant', maxPages: 95, qosClass: 'LATENCY' },
        { id: 'worker', parentId: 'sub1', maxPages: 70, qosClass: 'LATENCY' },
      ],
      events: [
        { seq: 1, tick: 1, op: 'ALLOC', cgId: 'worker', pages: 45 + (idx % 12) },
        { seq: 2, tick: 2, op: 'ALLOC', cgId: 'sub2', pages: 30 + (idx % 8) },
        ...(idx % 3 === 0 ? [{ seq: 3, tick: 3, op: 'SET_MAX', cgId: 'tenant', maxPages: 70 }] : []),
        { seq: 4, tick: 4, op: 'REPARENT', cgId: 'worker', newParentId: 'sub2' },
        { seq: 5, tick: 6, op: 'FREE', cgId: 'sub2', pages: 10 },
      ],
    })),
  },
  {
    id: 'git-pack-delta-chain',
    rootStage: 'stage2',
    spec: [
      'Content-addressed packfile copy-on-write blob store, chunk deduplication, first-fit-decreasing page packer, and storage billing pipeline (`stage1`..`stage6`, `runPipeline(bundle)`):',
      '- Logical blobs hold ordered extent lists `{ tag, bytes }`. `CLONE` creates an independent logical snapshot of `srcBlobId` under `blobId`; subsequent `APPEND`, `TRIM`, or `DROP` mutations on either the source blob or the cloned blob must never alter the other blob\'s extents.',
      '- `TRIM` reduces `extents[slot].bytes` to `Math.min(extents[slot].bytes, op.bytes)` and removes the extent slot if its byte length reaches `0`. `DROP` deletes non-pinned blobs.',
      '- Live extents across all surviving blobs are deduplicated by `(tag + ":" + bytes)` into unique physical chunks, packed into `packPageBytes` pages using first-fit-decreasing order (`bytes DESC, key ASC`, oversized chunks occupying `Math.ceil(bytes / packPageBytes)` dedicated contiguous pages), and priced for page footprint, waste bytes, index entries, and deduplication savings.',
    ].join('\n'),
    buggyCode: makeTask2Code('buggy'),
    bandAidDecoyCode: makeTask2Code('decoy'),
    referenceCode: makeTask2Code('ref'),
    failingTest: {
      input: {
        packPageBytes: 64,
        ops: [
          { commitSeq: 1, kind: 'CREATE', blobId: 'base', chunkTag: 'hdr', bytes: 24, pinned: true },
          { commitSeq: 2, kind: 'APPEND', blobId: 'base', chunkTag: 'body', bytes: 32 },
          { commitSeq: 3, kind: 'CLONE', blobId: 'feature', srcBlobId: 'base', pinned: false },
          { commitSeq: 4, kind: 'APPEND', blobId: 'feature', chunkTag: 'patch', bytes: 20 },
          { commitSeq: 5, kind: 'CLONE', blobId: 'release', srcBlobId: 'base', pinned: true },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          packPageBytes: 64,
          ops: [
            { commitSeq: 1, kind: 'CREATE', blobId: 'a', chunkTag: 't1', bytes: 30, pinned: false },
            { commitSeq: 2, kind: 'APPEND', blobId: 'a', chunkTag: 't2', bytes: 20 },
          ],
        },
      },
      {
        input: {
          packPageBytes: 64,
          ops: [
            { commitSeq: 1, kind: 'CREATE', blobId: 'a', chunkTag: 't1', bytes: 40, pinned: false },
            { commitSeq: 2, kind: 'TRIM', blobId: 'a', slot: 0, bytes: 25 },
          ],
        },
      },
      {
        input: {
          packPageBytes: 64,
          ops: [
            { commitSeq: 1, kind: 'CREATE', blobId: 'a', chunkTag: 't1', bytes: 50, pinned: true },
            { commitSeq: 2, kind: 'DROP', blobId: 'a' },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      packPageBytes: 64,
      ops: [
        { commitSeq: 1, kind: 'CREATE', blobId: 'b0', chunkTag: 'code', bytes: 36 + (idx % 15), pinned: true },
        { commitSeq: 2, kind: 'APPEND', blobId: 'b0', chunkTag: 'meta', bytes: 22 },
        { commitSeq: 3, kind: 'CLONE', blobId: 'b1', srcBlobId: 'b0', pinned: false },
        { commitSeq: 4, kind: 'TRIM', blobId: 'b1', slot: idx % 2, bytes: 10 + (idx % 9) },
        { commitSeq: 5, kind: 'APPEND', blobId: 'b1', chunkTag: 'tail', bytes: 14 },
      ],
    })),
  },
  {
    id: 'mvcc-snapshot-gc',
    rootStage: 'stage3',
    spec: [
      'MVCC snapshot-isolated transaction engine, watermark version-chain garbage collector, and prefix-scan audit pipeline (`stage1`..`stage6`, `runPipeline(input)`):',
      '- Transactions read from a consistent snapshot fixed at their `BEGIN` timestamp (`readTs`), seeing their own uncommitted local `PUT`/`DELETE` writes plus the newest committed version with `commitTs <= readTs` for every other key (`DELETE` commits a tombstone hiding older versions).',
      '- At `gcTs`, watermark garbage collection compacts pre-GC committed version chains (`watermark = min(gcTs, min open tx readTs)`) by pruning obsolete historical versions and dead floor tombstones that can never be observed by any active transaction open at `gcTs` or any future snapshot at `ts >= gcTs`, while strictly preserving every version still visible to active or future snapshots.',
      '- Post-GC transactions and prefix `SCAN` queries execute against the compacted chains, charging `4` memory units per final retained version minus up to `40` units of GC credit (`2` per pruned version).',
    ].join('\n'),
    buggyCode: makeTask3Code('buggy'),
    bandAidDecoyCode: makeTask3Code('decoy'),
    referenceCode: makeTask3Code('ref'),
    failingTest: {
      input: {
        gcTs: 20,
        finalScanPrefix: 'acct:',
        ops: [
          { ts: 1, type: 'BEGIN', txId: 't1' },
          { ts: 2, type: 'PUT', txId: 't1', key: 'acct:1', val: 120 },
          { ts: 3, type: 'PUT', txId: 't1', key: 'acct:2', val: 80 },
          { ts: 4, type: 'COMMIT', txId: 't1' },
          { ts: 10, type: 'BEGIN', txId: 't2' },
          { ts: 11, type: 'PUT', txId: 't2', key: 'acct:3', val: 50 },
          { ts: 12, type: 'COMMIT', txId: 't2' },
          { ts: 22, type: 'BEGIN', txId: 't3' },
          { ts: 23, type: 'SCAN', txId: 't3', prefix: 'acct:' },
          { ts: 24, type: 'COMMIT', txId: 't3' },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          gcTs: 5,
          finalScanPrefix: 'k:',
          ops: [
            { ts: 6, type: 'BEGIN', txId: 't1' },
            { ts: 7, type: 'PUT', txId: 't1', key: 'k:1', val: 40 },
            { ts: 8, type: 'COMMIT', txId: 't1' },
          ],
        },
      },
      {
        input: {
          gcTs: 10,
          finalScanPrefix: 'k:',
          ops: [
            { ts: 2, type: 'BEGIN', txId: 'r1' },
            { ts: 3, type: 'BEGIN', txId: 'w1' },
            { ts: 4, type: 'PUT', txId: 'w1', key: 'k:1', val: 90 },
            { ts: 5, type: 'COMMIT', txId: 'w1' },
            { ts: 12, type: 'SCAN', txId: 'r1', prefix: 'k:' },
          ],
        },
      },
      {
        input: {
          gcTs: 10,
          finalScanPrefix: 'x:',
          ops: [
            { ts: 10, type: 'BEGIN', txId: 'w1' },
            { ts: 10, type: 'PUT', txId: 'w1', key: 'x:1', val: 75 },
            { ts: 10, type: 'COMMIT', txId: 'w1' },
            { ts: 15, type: 'BEGIN', txId: 'r1' },
            { ts: 16, type: 'SCAN', txId: 'r1', prefix: 'x:' },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      gcTs: 20,
      finalScanPrefix: 'row:',
      ops: [
        { ts: 2, type: 'BEGIN', txId: 'init' },
        { ts: 3, type: 'PUT', txId: 'init', key: 'row:1', val: 100 + idx * 3 },
        { ts: 3, type: 'PUT', txId: 'init', key: 'row:2', val: 60 },
        ...(idx % 3 === 0 ? [{ ts: 3, type: 'PUT', txId: 'init', key: 'row:dead', val: 999 }] : []),
        { ts: 4, type: 'COMMIT', txId: 'init' },
        ...(idx % 3 === 0 ? [
          { ts: 5, type: 'BEGIN', txId: 'del' },
          { ts: 6, type: 'DELETE', txId: 'del', key: 'row:dead' },
          { ts: 7, type: 'COMMIT', txId: 'del' },
        ] : []),
        { ts: 8, type: 'BEGIN', txId: 'oldReader' },
        { ts: 11, type: 'BEGIN', txId: 'overwriter' },
        { ts: 12, type: 'PUT', txId: 'overwriter', key: 'row:1', val: 400 + idx },
        { ts: 13, type: 'COMMIT', txId: 'overwriter' },
        { ts: 15, type: 'BEGIN', txId: 'overwriter2' },
        { ts: 16, type: 'PUT', txId: 'overwriter2', key: 'row:1', val: 700 + idx },
        { ts: 17, type: 'COMMIT', txId: 'overwriter2' },
        { ts: 22, type: 'SCAN', txId: 'oldReader', prefix: 'row:' },
        { ts: 24, type: 'BEGIN', txId: 'lateReader' },
        { ts: 25, type: 'SCAN', txId: 'lateReader', prefix: 'row:' },
      ],
    })),
  },
  {
    id: 'sliding-rebate-ledger',
    rootStage: 'stage2',
    spec: [
      'Multi-timezone merchant payment localization, daily volume-tier fee rebate, streak bonus, and rolling reserve clearing pipeline (`stage1`..`stage6`, `runPipeline(payload)`):',
      '- `utcHour` represents integer hours relative to the UTC epoch (`utcHour = 0` is Day `0`, `00:00` UTC). Adding `merchant.tzOffset` yields the merchant\'s local hour offset from epoch, partitioned into contiguous 24-hour local calendar days (`localDay = ..., -1, 0, 1, ...`, each spanning local hours `0..23`) and local time-of-day fee bands (`0..5`: `NIGHT` `-30` bps, `6..17`: `DAY` `0` bps, `18..23`: `EVENING` `+25` bps on top of `140`/`220` bps card-present/not-present base fee, floored at `50` bps).',
      '- Within each `(merchantId, localDay)`, if `netVolume = max(0, grossSales - refunds - chargebacks)` reaches `dailyTierThreshold`, raw day fees receive a `25%` floor rebate; two consecutive local calendar days (`d` and `d + 1`) both reaching `dailyTierThreshold` earn an extra `25`-cent streak credit.',
      '- Chargebacks add `+150` bps to `reserveBps` on positive total net sales and `1500` cents dispute fee per chargeback; merchant negative net balances become processor deficits reducing `feeRevenue`.',
    ].join('\n'),
    buggyCode: makeTask4Code('buggy'),
    bandAidDecoyCode: makeTask4Code('decoy'),
    referenceCode: makeTask4Code('ref'),
    failingTest: {
      input: {
        merchants: [
          { id: 'm-nyc', tzOffset: -5, dailyTierThreshold: 50000, reserveBps: 500 },
        ],
        txns: [
          { merchantId: 'm-nyc', utcHour: 2, kind: 'SALE', cents: 10000, cardPresent: false },
          { merchantId: 'm-nyc', utcHour: 15, kind: 'SALE', cents: 12000, cardPresent: true },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          merchants: [{ id: 'm1', tzOffset: 0, dailyTierThreshold: 10000, reserveBps: 500 }],
          txns: [
            { merchantId: 'm1', utcHour: 4, kind: 'SALE', cents: 6000, cardPresent: true },
            { merchantId: 'm1', utcHour: 12, kind: 'SALE', cents: 6000, cardPresent: false },
          ],
        },
      },
      {
        input: {
          merchants: [{ id: 'm2', tzOffset: 3, dailyTierThreshold: 20000, reserveBps: 400 }],
          txns: [
            { merchantId: 'm2', utcHour: 16, kind: 'SALE', cents: 15000, cardPresent: false },
            { merchantId: 'm2', utcHour: 18, kind: 'REFUND', cents: 3000, cardPresent: false },
          ],
        },
      },
      {
        input: {
          merchants: [{ id: 'm3', tzOffset: -4, dailyTierThreshold: 8000, reserveBps: 500 }],
          txns: [
            { merchantId: 'm3', utcHour: 10, kind: 'SALE', cents: 9000, cardPresent: true },
            { merchantId: 'm3', utcHour: 34, kind: 'SALE', cents: 9000, cardPresent: true },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      merchants: [
        { id: 'west', tzOffset: -8, dailyTierThreshold: 15000, reserveBps: 400 },
        { id: 'east', tzOffset: -5, dailyTierThreshold: 12000, reserveBps: 500 },
      ],
      txns: [
        { merchantId: 'west', utcHour: 3, kind: 'SALE', cents: 8000 + idx * 100, cardPresent: false },
        { merchantId: 'west', utcHour: 18, kind: 'SALE', cents: 9000, cardPresent: true },
        { merchantId: 'west', utcHour: 27, kind: 'SALE', cents: 16000, cardPresent: true },
        { merchantId: 'east', utcHour: 1, kind: 'SALE', cents: 7000 + (idx % 6) * 500, cardPresent: idx % 2 === 0 },
        { merchantId: 'east', utcHour: 14, kind: 'SALE', cents: 7500, cardPresent: false },
        ...(idx % 4 === 0 ? [{ merchantId: 'east', utcHour: 16, kind: 'CHARGEBACK', cents: 2000, cardPresent: false }] : []),
      ],
    })),
  },
];
