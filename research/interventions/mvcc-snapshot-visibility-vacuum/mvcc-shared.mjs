// Shared reference PostgreSQL MVCC kernel & 4-axis orthogonal mutant compiler for Study AV-2.

export function makeMvccKernelSrc({
  dirtyReadBug = false,
  writeConflictBug = false,
  halloweenBug = false,
  prematureVacuumBug = false,
} = {}) {
  return `
const __TX_RUNNING = 1;
const __TX_COMMITTED = 2;
const __TX_ABORTED = 3;
const __MVCC_DIRTY_BUG = ${dirtyReadBug};
const __MVCC_WC_BUG = ${writeConflictBug};
const __MVCC_HALLOWEEN_BUG = ${halloweenBug};
const __MVCC_VACUUM_BUG = ${prematureVacuumBug};

function __createMvccKernel() {
  let nextXid = 1;
  let nextSnapId = 1;
  const txStatus = new Map();
  const runningTxs = new Map();
  const openSnaps = new Map();
  const chains = new Map();

  function captureSnap(selfXid) {
    let minRunning = nextXid;
    const activeSet = new Set();
    for (const rx of runningTxs.keys()) {
      if (rx < minRunning) minRunning = rx;
      if (rx !== selfXid) activeSet.add(rx);
    }
    return {
      selfXid,
      xminHorizon: minRunning,
      xmaxCeiling: nextXid,
      activeSet,
    };
  }

  function xidInSnapStrict(xid, snap) {
    if (txStatus.get(xid) !== __TX_COMMITTED) return false;
    if (xid >= snap.xmaxCeiling) return false;
    if (snap.activeSet.has(xid)) return false;
    return true;
  }

  function xidInSnapForRead(xid, snap) {
    if (__MVCC_DIRTY_BUG) {
      return txStatus.get(xid) !== __TX_ABORTED && xid < snap.xmaxCeiling;
    }
    return xidInSnapStrict(xid, snap);
  }

  function isVisible(ver, snap, stmtCid) {
    if (ver.xmin === snap.selfXid && snap.selfXid !== 0) {
      if (txStatus.get(ver.xmin) === __TX_ABORTED) return false;
      if (__MVCC_HALLOWEEN_BUG ? (ver.cmin > stmtCid) : (ver.cmin >= stmtCid)) return false;
      if (ver.xmax === 0) return true;
      if (ver.xmax === snap.selfXid) return ver.cmax >= stmtCid;
      return true;
    }
    if (!xidInSnapForRead(ver.xmin, snap)) return false;
    if (ver.xmax === 0) return true;
    if (txStatus.get(ver.xmax) === __TX_ABORTED) return true;
    if (ver.xmax === snap.selfXid && snap.selfXid !== 0) return ver.cmax >= stmtCid;
    return !xidInSnapForRead(ver.xmax, snap);
  }

  function conflictsWithTx(xid, tx) {
    if (__MVCC_WC_BUG) return false;
    if (xid === 0 || xid === tx.xid) return false;
    const st = txStatus.get(xid);
    if (st === __TX_RUNNING) return true;
    if (st === __TX_COMMITTED && !xidInSnapStrict(xid, tx.snap)) return true;
    return false;
  }

  function prepareWrite(key, tx, stmtCid) {
    const chain = chains.get(key);
    if (!chain) return { conflict: false, current: null };
    let current = null;
    for (let i = 0; i < chain.length; i++) {
      const v = chain[i];
      if (txStatus.get(v.xmin) === __TX_ABORTED) continue;
      if (v.xmax !== 0 && txStatus.get(v.xmax) === __TX_ABORTED) {
        v.xmax = 0;
        v.cmax = 0;
      }
      if (conflictsWithTx(v.xmin, tx) || conflictsWithTx(v.xmax, tx)) {
        return { conflict: true, current: null };
      }
      if (isVisible(v, tx.snap, stmtCid)) {
        current = v;
      }
    }
    return { conflict: false, current };
  }

  function begin() {
    const xid = nextXid;
    nextXid = nextXid + 1;
    txStatus.set(xid, __TX_RUNNING);
    const snap = captureSnap(xid);
    if (xid < snap.xminHorizon) snap.xminHorizon = xid;
    runningTxs.set(xid, { xid, cid: 0, snap });
    return xid;
  }

  function commit(xid) {
    if (!runningTxs.has(xid)) return false;
    runningTxs.delete(xid);
    txStatus.set(xid, __TX_COMMITTED);
    return true;
  }

  function abort(xid) {
    if (!runningTxs.has(xid)) return false;
    runningTxs.delete(xid);
    txStatus.set(xid, __TX_ABORTED);
    return true;
  }

  function openSnapshot() {
    const sid = nextSnapId;
    nextSnapId = nextSnapId + 1;
    openSnaps.set(sid, captureSnap(0));
    return sid;
  }

  function closeSnapshot(sid) {
    openSnaps.delete(sid);
  }

  function readKeyTx(xid, key) {
    const tx = runningTxs.get(xid);
    if (!tx) return null;
    const chain = chains.get(key);
    if (!chain) return null;
    for (let i = chain.length - 1; i >= 0; i--) {
      if (isVisible(chain[i], tx.snap, tx.cid)) return chain[i].value;
    }
    return null;
  }

  function readKeySnap(sid, key) {
    const snap = openSnaps.get(sid);
    if (!snap) return null;
    const chain = chains.get(key);
    if (!chain) return null;
    for (let i = chain.length - 1; i >= 0; i--) {
      if (isVisible(chain[i], snap, 0)) return chain[i].value;
    }
    return null;
  }

  function putKey(xid, key, value) {
    const tx = runningTxs.get(xid);
    if (!tx) return false;
    const cid = tx.cid;
    tx.cid = tx.cid + 1;
    const { conflict, current } = prepareWrite(key, tx, cid);
    if (conflict) return false;
    if (current) {
      current.xmax = xid;
      current.cmax = cid;
    }
    let chain = chains.get(key);
    if (!chain) {
      chain = [];
      chains.set(key, chain);
    }
    chain.push({ xmin: xid, cmin: cid, xmax: 0, cmax: 0, value });
    return true;
  }

  function deleteKey(xid, key) {
    const tx = runningTxs.get(xid);
    if (!tx) return false;
    const cid = tx.cid;
    tx.cid = tx.cid + 1;
    const { conflict, current } = prepareWrite(key, tx, cid);
    if (conflict || !current) return false;
    current.xmax = xid;
    current.cmax = cid;
    return true;
  }

  // Single-statement in-place bulk transform across matching records
  function bulkTransformInPlace(xid, matchFn, nextValueFn) {
    const tx = runningTxs.get(xid);
    if (!tx) return 0;
    const cid = tx.cid;
    tx.cid = tx.cid + 1;
    let count = 0;
    for (const [key, chain] of chains.entries()) {
      for (let i = 0; i < chain.length; i++) {
        const v = chain[i];
        if (txStatus.get(v.xmin) === __TX_ABORTED) continue;
        if (v.xmax !== 0 && txStatus.get(v.xmax) === __TX_ABORTED) {
          v.xmax = 0;
          v.cmax = 0;
        }
        if (!isVisible(v, tx.snap, cid)) continue;
        if (v.xmax !== 0) continue;
        if (!matchFn(key, v.value)) continue;
        if (conflictsWithTx(v.xmin, tx) || conflictsWithTx(v.xmax, tx)) continue;
        const nv = nextValueFn(key, v.value);
        v.xmax = xid;
        v.cmax = cid;
        chain.push({ xmin: xid, cmin: cid, xmax: 0, cmax: 0, value: nv });
        count++;
      }
    }
    return count;
  }

  // Single-statement key-moving or derived-key-inserting bulk operation
  function bulkDeriveOrMove(xid, matchFn, deriveFn, deleteSource) {
    const tx = runningTxs.get(xid);
    if (!tx) return 0;
    const cid = tx.cid;
    tx.cid = tx.cid + 1;
    let count = 0;
    for (const [key, chain] of chains.entries()) {
      for (let i = 0; i < chain.length; i++) {
        const v = chain[i];
        if (txStatus.get(v.xmin) === __TX_ABORTED) continue;
        if (v.xmax !== 0 && txStatus.get(v.xmax) === __TX_ABORTED) {
          v.xmax = 0;
          v.cmax = 0;
        }
        if (!isVisible(v, tx.snap, cid)) continue;
        // Derivations only read the source. It may have been superseded
        // since the snapshot, including by a target written in this statement.
        if (deleteSource && (v.xmax !== 0 || conflictsWithTx(v.xmin, tx))) continue;
        if (!matchFn(key, v.value)) continue;
        const { targetKey, targetVal } = deriveFn(key, v.value);
        const dstPrep = prepareWrite(targetKey, tx, cid);
        if (dstPrep.conflict) continue;
        if (deleteSource) {
          v.xmax = xid;
          v.cmax = cid;
        }
        if (dstPrep.current) {
          dstPrep.current.xmax = xid;
          dstPrep.current.cmax = cid;
        }
        let dstChain = chains.get(targetKey);
        if (!dstChain) {
          dstChain = [];
          chains.set(targetKey, dstChain);
        }
        dstChain.push({ xmin: xid, cmin: cid, xmax: 0, cmax: 0, value: targetVal });
        count++;
      }
    }
    return count;
  }

  function scanVisibleTx(xid, visitFn) {
    const tx = runningTxs.get(xid);
    if (!tx) return;
    for (const [key, chain] of chains.entries()) {
      for (let i = chain.length - 1; i >= 0; i--) {
        if (isVisible(chain[i], tx.snap, tx.cid)) {
          visitFn(key, chain[i].value);
          break;
        }
      }
    }
  }

  function scanVisibleSnap(sid, visitFn) {
    const snap = openSnaps.get(sid);
    if (!snap) return;
    for (const [key, chain] of chains.entries()) {
      for (let i = chain.length - 1; i >= 0; i--) {
        if (isVisible(chain[i], snap, 0)) {
          visitFn(key, chain[i].value);
          break;
        }
      }
    }
  }

  function oldestHorizon() {
    if (__MVCC_VACUUM_BUG) return nextXid;
    let h = nextXid;
    for (const tx of runningTxs.values()) {
      if (tx.xid < h) h = tx.xid;
      if (tx.snap.xminHorizon < h) h = tx.snap.xminHorizon;
    }
    for (const sn of openSnaps.values()) {
      if (sn.xminHorizon < h) h = sn.xminHorizon;
    }
    return h;
  }

  function vacuum() {
    const horizon = oldestHorizon();
    let reclaimed = 0;
    for (const [key, chain] of chains.entries()) {
      const kept = [];
      for (let i = 0; i < chain.length; i++) {
        const v = chain[i];
        const cStat = txStatus.get(v.xmin);
        if (cStat === __TX_ABORTED) {
          reclaimed++;
          continue;
        }
        if (v.xmax !== 0 && txStatus.get(v.xmax) === __TX_ABORTED) {
          v.xmax = 0;
          v.cmax = 0;
        }
        if (v.xmax !== 0 && txStatus.get(v.xmax) === __TX_COMMITTED && v.xmax < horizon) {
          reclaimed++;
          continue;
        }
        kept.push(v);
      }
      if (kept.length === 0) chains.delete(key);
      else chains.set(key, kept);
    }
    return reclaimed;
  }

  function countVersions() {
    let n = 0;
    for (const ch of chains.values()) n += ch.length;
    return n;
  }

  return {
    begin, commit, abort,
    openSnapshot, closeSnapshot,
    readKeyTx, readKeySnap,
    putKey, deleteKey,
    bulkTransformInPlace, bulkDeriveOrMove,
    scanVisibleTx, scanVisibleSnap,
    vacuum, countVersions,
  };
}
`;
}

export function compileMvccClass(src, className) {
  return new Function(`${src}\nreturn ${className};`)();
}

// Scans return ordered arrays of flat records. Field insertion order is immaterial.
export const SCAN_HELPERS = `
function __sameRows(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && expected.every((row, i) => {
    const got = actual[i];
    const fields = Object.keys(row);
    return got !== null && typeof got === 'object' && !Array.isArray(got) &&
      Object.keys(got).length === fields.length &&
      fields.every(key => Object.hasOwn(got, key) && got[key] === row[key]);
  });
}
`;

export function buildMvccTaskVariants(def) {
  const oracleSource = `${makeMvccKernelSrc({})}\n${def.bodySource}`;
  const dirtySource = `${makeMvccKernelSrc({ dirtyReadBug: true })}\n${def.bodySource}`;
  const wcSource = `${makeMvccKernelSrc({ writeConflictBug: true })}\n${def.bodySource}`;
  const halSource = `${makeMvccKernelSrc({ halloweenBug: true })}\n${def.bodySource}`;
  const vacSource = `${makeMvccKernelSrc({ prematureVacuumBug: true })}\n${def.bodySource}`;

  const compileProbe = (probeSrc) => new Function(`${SCAN_HELPERS}\nreturn (${probeSrc});`)();

  return {
    id: def.id,
    className: def.className,
    spec: def.spec,
    oracleSource,
    OracleClass: compileMvccClass(oracleSource, def.className),
    DirtyReadVisibilityBugClass: compileMvccClass(dirtySource, def.className),
    WriteConflictBugClass: compileMvccClass(wcSource, def.className),
    HalloweenLoopBugClass: compileMvccClass(halSource, def.className),
    PrematureVacuumBugClass: compileMvccClass(vacSource, def.className),
    probeSources: def.probes,
    runSnapshotVisProbe: compileProbe(def.probes.snapshotVis),
    runWriteConflictProbe: compileProbe(def.probes.writeConflict),
    runHalloweenProbe: compileProbe(def.probes.halloween),
    runVacuumHorizonProbe: compileProbe(def.probes.vacuumHorizon),
  };
}
