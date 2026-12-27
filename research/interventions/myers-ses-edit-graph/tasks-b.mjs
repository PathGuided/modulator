const MYERS_CORE = `
  function myersSteps(a, b, eqFn, maxBudget) {
    let pre = 0, n = a.length, m = b.length;
    while (pre < n && pre < m && eqFn(a[pre], b[pre])) pre = pre + 1;
    while (n > pre && m > pre && eqFn(a[n - 1], b[m - 1])) { n = n - 1; m = m - 1; }
    const N = n - pre, M = m - pre;
    const sufLen = a.length - n;
    const limit = maxBudget !== undefined ? Math.min(N + M, maxBudget) : (N + M);
    if (Math.abs(N - M) > limit) return null;

    if (N === 0 && M === 0) {
      const steps = [];
      for (let i = 0; i < pre; i++) steps.push([0, i, i]);
      return { editDistance: 0, steps };
    }

    const off = limit + 1;
    const V = new Int32Array(2 * off + 3);
    const trace = [];
    let finalD = -1;

    for (let d = 0; d <= limit; d++) {
      trace.push(V.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x;
        if (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) {
          x = V[off + k + 1];
        } else {
          x = V[off + k - 1] + 1;
        }
        let y = x - k;
        while (x < N && y < M && eqFn(a[pre + x], b[pre + y])) {
          x = x + 1;
          y = y + 1;
        }
        V[off + k] = x;
        if (x >= N && y >= M) {
          finalD = d;
          break;
        }
      }
      if (finalD !== -1) break;
    }

    if (finalD === -1) return null;

    const midRev = [];
    let x = N, y = M;
    for (let d = finalD; d >= 1; d--) {
      const k = x - y;
      const snap = trace[d];
      const down = (k === -d || (k !== d && snap[(k - 1) + d + 1] < snap[(k + 1) + d + 1]));
      const prevK = down ? k + 1 : k - 1;
      const prevX = snap[prevK + d + 1];
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) {
        x = x - 1;
        y = y - 1;
        midRev.push([0, pre + x, pre + y]);
      }
      if (down) {
        y = y - 1;
        midRev.push([2, pre + x, pre + y]);
      } else {
        x = x - 1;
        midRev.push([1, pre + x, pre + y]);
      }
    }
    while (x > 0 && y > 0) {
      x = x - 1;
      y = y - 1;
      midRev.push([0, pre + x, pre + y]);
    }
    midRev.reverse();

    const steps = [];
    for (let i = 0; i < pre; i++) steps.push([0, i, i]);
    for (let i = 0; i < midRev.length; i++) steps.push(midRev[i]);
    for (let i = 0; i < sufLen; i++) steps.push([0, n + i, m + i]);
    return { editDistance: finalD, steps };
  }
`;

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Three-Way Line Merge & Conflict Detector (`three-way-line-merge-conflict-engine`)
  // ---------------------------------------------------------------------------
  {
    id: 'three-way-line-merge-conflict-engine',
    fnName: 'threeWayLineMerge',
    spec: [
      'Implement `threeWayLineMerge(baseLines, oursLines, theirsLines)` in JavaScript (`baseLines`, `oursLines`, `theirsLines`: `string[]` up to `8,000` lines each, `D <= 44` edits on each side).',
      '1. Compute exact Shortest Edit Scripts (SES) for `baseLines -> oursLines` (`oursEditDistance`) and `baseLines -> theirsLines` (`theirsEditDistance`).',
      '2. Convert each side\'s SES into maximal non-empty contiguous edit hunks `{ baseStart, baseEnd, replacement: string[] }` over 0-based `baseLines` intervals `[baseStart, baseEnd)` (`baseStart === baseEnd` for a pure insertion before `baseStart`; adjacent/contiguous non-`KEEP` operations on the same side belong to one hunk).',
      '3. Merge the two sorted hunk lists against `baseLines`:',
      '   - Two hunks from opposite sides conflict iff they overlap (`max(a.baseStart, b.baseStart) < min(a.baseEnd, b.baseEnd)`) OR touch the exact same empty insertion point (`a.baseStart === b.baseStart && a.baseEnd === b.baseEnd`), UNLESS both sides cover the exact same `[baseStart, baseEnd)` and produce identical `replacement` arrays (false conflict / identical edit -> accept cleanly!). Notice: an insertion `[p, p)` at the boundary of a deletion `[p, q)` (`q > p`) also conflicts if `p === baseStart` — specifically treat opposite-side hunks `a` and `b` as overlapping whenever `!(a.baseEnd < b.baseStart || b.baseEnd < a.baseStart || (a.baseEnd === b.baseStart && a.baseStart < a.baseEnd && b.baseStart < b.baseEnd))`...',
      '   To keep boundary semantics crisp and standard: group opposite-side hunks into a transitive overlap cluster whenever their closed-open intervals overlap (`a.baseStart < b.baseEnd && b.baseStart < a.baseEnd`) OR both are pure insertions at the same index (`a.baseStart === a.baseEnd && b.baseStart === b.baseEnd && a.baseStart === b.baseStart`) OR a pure insertion `[p, p)` falls at or inside a deletion `[s, e)` (`s <= p && p <= e` with `s < e`).',
      '   - For any cluster containing hunks from BOTH sides over union base span `[uStart, uEnd)`: compute `oursSlice` (applying `ours` hunks in `[uStart, uEnd)` to `baseLines.slice(uStart, uEnd)`) and `theirsSlice` (applying `theirs` hunks in `[uStart, uEnd)` to `baseLines.slice(uStart, uEnd)`). If `oursSlice` and `theirsSlice` are element-by-element equal, emit `oursSlice` cleanly (`conflict: false`); otherwise emit `{ conflict: true, base: baseLines.slice(uStart, uEnd), ours: oursSlice, theirs: theirsSlice }`.',
      '   - Coalesce adjacent non-conflict lines into `{ conflict: false, lines: string[] }` chunks (omit empty `lines: []`).',
      'Return `{ clean: boolean, oursEditDistance: number, theirsEditDistance: number, chunks }`.',
    ].join('\n'),
    oracleCode: `function threeWayLineMerge(baseLines, oursLines, theirsLines) {
  ${MYERS_CORE}
  const dO = myersSteps(baseLines, oursLines, (u, v) => u === v);
  const dT = myersSteps(baseLines, theirsLines, (u, v) => u === v);

  function toHunks(steps, targetLines) {
    const hunks = [];
    let i = 0;
    while (i < steps.length) {
      if (steps[i][0] === 0) { i++; continue; }
      const baseStart = steps[i][1];
      let baseEnd = baseStart;
      const replacement = [];
      while (i < steps.length && steps[i][0] !== 0) {
        if (steps[i][0] === 1) baseEnd = steps[i][1] + 1;
        else replacement.push(targetLines[steps[i][2]]);
        i++;
      }
      hunks.push({ baseStart, baseEnd, replacement });
    }
    return hunks;
  }

  function conflictPair(a, b) {
    const aIns = a.baseStart === a.baseEnd;
    const bIns = b.baseStart === b.baseEnd;
    if (aIns && bIns) return a.baseStart === b.baseStart;
    if (aIns) return b.baseStart <= a.baseStart && a.baseStart <= b.baseEnd;
    if (bIns) return a.baseStart <= b.baseStart && b.baseStart <= a.baseEnd;
    return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
  }

  const hO = toHunks(dO.steps, oursLines).map(h => ({ ...h, side: 0 }));
  const hT = toHunks(dT.steps, theirsLines).map(h => ({ ...h, side: 1 }));
  const all = [...hO, ...hT].sort((a, b) => (a.baseStart - b.baseStart) || (a.baseEnd - b.baseEnd) || (a.side - b.side));

  const chunks = [];
  function pushClean(arr) {
    if (!arr.length) return;
    if (chunks.length && !chunks[chunks.length - 1].conflict) {
      chunks[chunks.length - 1].lines.push(...arr);
    } else {
      chunks.push({ conflict: false, lines: arr.slice() });
    }
  }

  function applySide(uStart, uEnd, subHunks) {
    const out = [];
    let cur = uStart;
    for (const h of subHunks) {
      while (cur < h.baseStart) out.push(baseLines[cur++]);
      out.push(...h.replacement);
      cur = h.baseEnd;
    }
    while (cur < uEnd) out.push(baseLines[cur++]);
    return out;
  }

  let clean = true;
  let basePos = 0;
  let idx = 0;

  while (idx < all.length) {
    const group = [all[idx]];
    let uStart = all[idx].baseStart;
    let uEnd = all[idx].baseEnd;
    idx++;
    while (idx < all.length) {
      const cand = all[idx];
      let hits = false;
      for (const g of group) {
        if (g.side !== cand.side && conflictPair(g, cand)) { hits = true; break; }
      }
      if (!hits && cand.baseStart < uEnd) hits = true;
      if (!hits) break;
      group.push(cand);
      if (cand.baseStart < uStart) uStart = cand.baseStart;
      if (cand.baseEnd > uEnd) uEnd = cand.baseEnd;
      idx++;
    }

    if (basePos < uStart) {
      pushClean(baseLines.slice(basePos, uStart));
    }
    const oSub = group.filter(g => g.side === 0);
    const tSub = group.filter(g => g.side === 1);
    if (oSub.length === 0) {
      pushClean(applySide(uStart, uEnd, tSub));
    } else if (tSub.length === 0) {
      pushClean(applySide(uStart, uEnd, oSub));
    } else {
      const oLines = applySide(uStart, uEnd, oSub);
      const tLines = applySide(uStart, uEnd, tSub);
      let same = oLines.length === tLines.length;
      if (same) {
        for (let k = 0; k < oLines.length; k++) if (oLines[k] !== tLines[k]) { same = false; break; }
      }
      if (same) {
        pushClean(oLines);
      } else {
        clean = false;
        chunks.push({ conflict: true, base: baseLines.slice(uStart, uEnd), ours: oLines, theirs: tLines });
      }
    }
    basePos = uEnd;
  }

  if (basePos < baseLines.length) pushClean(baseLines.slice(basePos));

  return {
    clean,
    oursEditDistance: dO.editDistance,
    theirsEditDistance: dT.editDistance,
    chunks,
  };
}`,
    naiveCode: `function threeWayLineMerge(baseLines, oursLines, theirsLines) {
  const N = baseLines.length, M = oursLines.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * (M + 1) + j] = baseLines[i - 1] === oursLines[j - 1]
        ? dp[(i - 1) * (M + 1) + j - 1] + 1
        : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  return { clean: true, oursEditDistance: 0, theirsEditDistance: 0, chunks: [] };
}`,
    verifierSource: `((threeWayLineMerge) => {
      // 1. Clean non-overlapping edits + identical shared edit:
      const base1 = ['a', 'b', 'c', 'd', 'e', 'f'];
      const ours1 = ['A', 'b', 'c', 'SHARED', 'e', 'f'];
      const thrs1 = ['a', 'b', 'c', 'SHARED', 'e', 'F'];
      const m1 = threeWayLineMerge(base1, ours1, thrs1);
      if (!m1.clean || m1.oursEditDistance !== 4 || m1.theirsEditDistance !== 4 || m1.chunks.length !== 1) {
        throw new Error('[RoundtripReplayMismatch] Clean 3-way merge failed: ' + JSON.stringify(m1));
      }
      if (JSON.stringify(m1.chunks[0].lines) !== JSON.stringify(['A', 'b', 'c', 'SHARED', 'e', 'F'])) {
        throw new Error('[RoundtripReplayMismatch] Merged lines wrong: ' + JSON.stringify(m1.chunks[0].lines));
      }

      // 2. True overlapping conflict on 'c':
      const m2 = threeWayLineMerge(['a', 'c', 'e'], ['a', 'C_OURS', 'e'], ['a', 'C_THEIRS', 'e']);
      if (m2.clean !== false || !m2.chunks.some(c => c.conflict && c.ours[0] === 'C_OURS' && c.theirs[0] === 'C_THEIRS')) {
        throw new Error('[RoundtripReplayMismatch] Expected conflict chunk on c');
      }

      // 3. Scale gate: 6 three-way merges (12 diffs) of 8,000-line configs with D = 40 untrimmable non-overlapping edits!
      for (let rep = 0; rep < 6; rep++) {
        const b = Array.from({ length: 8000 }, (_, i) => 'cfg_' + i);
        const o = b.slice(), t = b.slice();
        o[3] = 'o_top_' + rep; o[7990] = 'o_bot_' + rep;
        t[8] = 't_top_' + rep; t[7996] = 't_bot_' + rep;
        for (let k = 1; k <= 18; k++) {
          o[k * 400] = 'o_' + rep + '_' + k;
          t[k * 400 + 20] = 't_' + rep + '_' + k;
        }
        const expected = b.map((line, i) => o[i] === line ? t[i] : o[i]);
        const m = threeWayLineMerge(b, o, t);
        if (!m.clean || m.oursEditDistance !== 40 || m.theirsEditDistance !== 40 || m.chunks.length !== 1 ||
            m.chunks[0].conflict !== false || JSON.stringify(m.chunks[0].lines) !== JSON.stringify(expected)) {
          throw new Error('[NonMinimalSesGreedyTrap] Scale 3-way merge failed');
        }
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Keyed Record Array Positional SES & Move/Modify Reconciler (`keyed-record-schema-delta-reconciler`)
  // ---------------------------------------------------------------------------
  {
    id: 'keyed-record-schema-delta-reconciler',
    fnName: 'reconcileKeyedRecordArrays',
    spec: [
      'Implement `reconcileKeyedRecordArrays(oldRecords, newRecords)` in JavaScript where `oldRecords` and `newRecords` are arrays of up to `8,000` objects `{ id: string, payloadHash: string }` (each `id` is unique within `oldRecords` and unique within `newRecords`; `D <= 55` positional edits).',
      '1. Two records match as an ordered `KEEP` step iff `a.id === b.id && a.payloadHash === b.payloadHash`. Compute an **exact Shortest Edit Script (SES)** over the ordered sequences minimizing `sesDistance = totalDeletes + totalInserts`.',
      '2. Classify every record `id` across the SES:',
      '   - Matched by a `KEEP` step: increments `unchangedCount`.',
      '   - Appears ONLY in `DELETE` steps (absent from `newRecords`): add `id` to `removedIds` (sorted lexicographically ascending).',
      '   - Appears ONLY in `INSERT` steps (absent from `oldRecords`): add `id` to `addedIds` (sorted lexicographically ascending).',
      '   - Appears in BOTH a `DELETE` step and an `INSERT` step with **different** `payloadHash`: add `id` to `modifiedIds` (sorted lexicographically ascending).',
      '   - Appears in BOTH a `DELETE` step and an `INSERT` step with **identical** `payloadHash` (out-of-order move!): add `id` to `reorderedIds` (sorted lexicographically ascending).',
      'Return `{ sesDistance, unchangedCount, addedIds, removedIds, modifiedIds, reorderedIds }`.',
    ].join('\n'),
    oracleCode: `function reconcileKeyedRecordArrays(oldRecords, newRecords) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(
    oldRecords,
    newRecords,
    (a, b) => a.id === b.id && a.payloadHash === b.payloadHash
  );

  let unchangedCount = 0;
  const delMap = new Map();
  const insMap = new Map();

  for (let i = 0; i < steps.length; i++) {
    const [kind, oi, ni] = steps[i];
    if (kind === 0) unchangedCount++;
    else if (kind === 1) delMap.set(oldRecords[oi].id, oldRecords[oi].payloadHash);
    else insMap.set(newRecords[ni].id, newRecords[ni].payloadHash);
  }

  const addedIds = [], removedIds = [], modifiedIds = [], reorderedIds = [];
  for (const [id, oldHash] of delMap.entries()) {
    if (!insMap.has(id)) removedIds.push(id);
    else if (insMap.get(id) === oldHash) reorderedIds.push(id);
    else modifiedIds.push(id);
  }
  for (const id of insMap.keys()) {
    if (!delMap.has(id)) addedIds.push(id);
  }

  addedIds.sort();
  removedIds.sort();
  modifiedIds.sort();
  reorderedIds.sort();

  return {
    sesDistance: editDistance,
    unchangedCount,
    addedIds,
    removedIds,
    modifiedIds,
    reorderedIds,
  };
}`,
    naiveCode: `function reconcileKeyedRecordArrays(oldRecords, newRecords) {
  const N = oldRecords.length, M = newRecords.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const eq = oldRecords[i - 1].id === newRecords[j - 1].id && oldRecords[i - 1].payloadHash === newRecords[j - 1].payloadHash;
      dp[i * (M + 1) + j] = eq ? dp[(i - 1) * (M + 1) + j - 1] + 1 : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  return { sesDistance: N + M - 2 * dp[N * (M + 1) + M], unchangedCount: 0, addedIds: [], removedIds: [], modifiedIds: [], reorderedIds: [] };
}`,
    verifierSource: `((reconcileKeyedRecordArrays) => {
      // Move 1 record ('r5') from tail to head across 4 kept records -> exact SES moves ONLY 'r5' (sesDistance = 2, reorderedIds = ['r5']),
      // NOT deleting 4 records ('r1'..'r4')! Plus modify 'r2', delete 'r0', add 'r9'!
      const oldR = [
        { id: 'r0', payloadHash: 'h0' },
        { id: 'r1', payloadHash: 'h1' },
        { id: 'r2', payloadHash: 'h2' },
        { id: 'r3', payloadHash: 'h3' },
        { id: 'r4', payloadHash: 'h4' },
        { id: 'r5', payloadHash: 'h5' },
      ];
      const newR = [
        { id: 'r5', payloadHash: 'h5' },
        { id: 'r1', payloadHash: 'h1' },
        { id: 'r2', payloadHash: 'h2_NEW' },
        { id: 'r3', payloadHash: 'h3' },
        { id: 'r4', payloadHash: 'h4' },
        { id: 'r9', payloadHash: 'h9' },
      ];
      // Kept: r1, r3, r4 (3). Deleted: r0, r2(h2), r5 (3). Inserted: r5, r2(h2_NEW), r9 (3). sesDistance = 6!
      const res1 = reconcileKeyedRecordArrays(oldR, newR);
      if (res1.sesDistance !== 6 || res1.unchangedCount !== 3) {
        throw new Error('[NonMinimalSesGreedyTrap] Expected sesDistance=6, unchanged=3, got ' + JSON.stringify(res1));
      }
      if (
        JSON.stringify(res1.addedIds) !== JSON.stringify(['r9']) ||
        JSON.stringify(res1.removedIds) !== JSON.stringify(['r0']) ||
        JSON.stringify(res1.modifiedIds) !== JSON.stringify(['r2']) ||
        JSON.stringify(res1.reorderedIds) !== JSON.stringify(['r5'])
      ) {
        throw new Error('[RoundtripReplayMismatch] Classification wrong: ' + JSON.stringify(res1));
      }

      for (let rep = 0; rep < 12; rep++) {
        const a = Array.from({ length: 8000 }, (_, i) => ({ id: 'id_' + i, payloadHash: 'p_' + i }));
        const b = a.map(x => ({ ...x }));
        b[3] = { id: 'id_3', payloadHash: 'mod_top_' + rep };
        b[7995] = { id: 'id_7995', payloadHash: 'mod_bot_' + rep };
        for (let k = 1; k <= 22; k++) b[k * 340] = { id: 'id_' + (k * 340), payloadHash: 'mod_' + rep + '_' + k };
        const modified = b.filter((v, i) => v.payloadHash !== a[i].payloadHash).map(v => v.id).sort();
        const r = reconcileKeyedRecordArrays(a, b);
        if (r.sesDistance !== 48 || r.unchangedCount !== 7976 || JSON.stringify(r.modifiedIds) !== JSON.stringify(modified) ||
            r.addedIds.length || r.removedIds.length || r.reorderedIds.length) {
          throw new Error('[NonMinimalSesGreedyTrap] Scale record reconcile failed');
        }
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Exact LCS Length & Maximal Contiguous Edit-Hunk Extractor (`patience-anchor-myers-structural-differ`)
  // ---------------------------------------------------------------------------
  {
    id: 'patience-anchor-myers-structural-differ',
    fnName: 'extractExactLcsAndEditHunks',
    spec: [
      'Implement `extractExactLcsAndEditHunks(oldSeq, newSeq)` in JavaScript (`oldSeq`, `newSeq`: `string[]` up to `8,000` elements each, `D <= 55` edits).',
      'Compute an **exact Shortest Edit Script (SES)** (`editDistance = oldSeq.length + newSeq.length - 2 * lcsLength` strictly minimal, so `lcsLength` is the exact maximum Longest Common Subsequence length) and extract maximal non-empty contiguous edit blocks between matched LCS elements:',
      '- Each block in `editBlocks` has `{ oldStart, oldEnd, newStart, newEnd, deleted: string[], inserted: string[] }` where `deleted = oldSeq.slice(oldStart, oldEnd)` and `inserted = newSeq.slice(newStart, newEnd)` (`deleted.length + inserted.length >= 1`), separated by at least `1` matched `KEEP` element between consecutive blocks.',
      '- Return `{ lcsLength: number, editDistance: number, editBlocks: Array<...> }`.',
    ].join('\n'),
    oracleCode: `function extractExactLcsAndEditHunks(oldSeq, newSeq) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(oldSeq, newSeq, (u, v) => u === v);
  const lcsLength = (oldSeq.length + newSeq.length - editDistance) / 2;
  const editBlocks = [];

  let i = 0;
  while (i < steps.length) {
    if (steps[i][0] === 0) { i++; continue; }
    const oldStart = steps[i][1];
    const newStart = steps[i][2];
    let oldEnd = oldStart;
    let newEnd = newStart;
    const deleted = [];
    const inserted = [];
    while (i < steps.length && steps[i][0] !== 0) {
      if (steps[i][0] === 1) {
        deleted.push(oldSeq[steps[i][1]]);
        oldEnd = steps[i][1] + 1;
      } else {
        inserted.push(newSeq[steps[i][2]]);
        newEnd = steps[i][2] + 1;
      }
      i++;
    }
    editBlocks.push({ oldStart, oldEnd, newStart, newEnd, deleted, inserted });
  }

  return { lcsLength, editDistance, editBlocks };
}`,
    naiveCode: `function extractExactLcsAndEditHunks(oldSeq, newSeq) {
  const N = oldSeq.length, M = newSeq.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * (M + 1) + j] = oldSeq[i - 1] === newSeq[j - 1]
        ? dp[(i - 1) * (M + 1) + j - 1] + 1
        : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  const lcs = dp[N * (M + 1) + M];
  return { lcsLength: lcs, editDistance: N + M - 2 * lcs, editBlocks: [] };
}`,
    verifierSource: `((extractExactLcsAndEditHunks) => {
      function applyBlocks(oldSeq, blocks) {
        const out = [];
        let cur = 0, edits = 0;
        for (const b of blocks) {
          if (b.oldStart < cur) throw new Error('[RoundtripReplayMismatch] Overlapping block');
          while (cur < b.oldStart) out.push(oldSeq[cur++]);
          if (out.length !== b.newStart) throw new Error('[RoundtripReplayMismatch] newStart mismatch');
          if (JSON.stringify(oldSeq.slice(b.oldStart, b.oldEnd)) !== JSON.stringify(b.deleted)) {
            throw new Error('[RoundtripReplayMismatch] deleted slice mismatch');
          }
          out.push(...b.inserted);
          if (out.length !== b.newEnd) throw new Error('[RoundtripReplayMismatch] newEnd mismatch');
          cur = b.oldEnd;
          edits += b.deleted.length + b.inserted.length;
        }
        while (cur < oldSeq.length) out.push(oldSeq[cur++]);
        return { out, edits };
      }

      const a = ['A','B','A','C','A','B','A'];
      const b = ['B','A','B','A','C','A'];
      // Exact LCS length = 5 (['A','B','A','C','A'] or ['B','A','C','A']? Wait: B,A,B,A,C,A vs A,B,A,C,A,B,A -> ['A','B','A','C','A'] has len 5 in both: indices 0,1,2,3,4 in a and 1,2,3,4,5 in b!), so editDistance = 7 + 6 - 10 = 3!
      const r1 = extractExactLcsAndEditHunks(a, b);
      if (r1.lcsLength !== 5 || r1.editDistance !== 3) {
        throw new Error('[NonMinimalSesGreedyTrap] Expected lcs=5, editDistance=3, got ' + JSON.stringify(r1));
      }
      const replay = applyBlocks(a, r1.editBlocks);
      if (replay.edits !== 3 || JSON.stringify(replay.out) !== JSON.stringify(b)) {
        throw new Error('[RoundtripReplayMismatch] Block replay failed');
      }

      for (let rep = 0; rep < 12; rep++) {
        const s1 = Array.from({ length: 8000 }, (_, i) => 'ln_' + i);
        const s2 = s1.slice();
        s2[4] = 'x_' + rep; s2[7995] = 'y_' + rep;
        for (let k = 1; k <= 22; k++) s2[k * 340] = 'z_' + rep + '_' + k;
        const d = extractExactLcsAndEditHunks(s1, s2);
        if (d.editDistance !== 48 || d.lcsLength !== 7976) throw new Error('[NonMinimalSesGreedyTrap] Scale LCS wrong');
        const replay = applyBlocks(s1, d.editBlocks);
        if (replay.edits !== 48 || JSON.stringify(replay.out) !== JSON.stringify(s2)) throw new Error('[RoundtripReplayMismatch] Scale replay wrong');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Tabular CSV Row Positional Patch Synchronizer (`csv-row-positional-patch-synchronizer`)
  // ---------------------------------------------------------------------------
  {
    id: 'csv-row-positional-patch-synchronizer',
    fnName: 'buildCsvPositionalDelta',
    spec: [
      'Implement `buildCsvPositionalDelta(oldCsvRows, newCsvRows)` in JavaScript (`oldCsvRows`, `newCsvRows`: `string[]` up to `8,000` rows each, `D <= 55` row edits).',
      'Compute an **exact Shortest Edit Script (SES)** minimizing `rowEditDistance = totalDropped + totalAdded` and emit a coalesced streaming row patch `{ rowEditDistance: number, unchangedRows: number, deltaScript: DeltaCmd[] }` where:',
      '- Each `DeltaCmd` is `{ op: "SKIP", count: number }` (`count >= 1`, copy `count` rows from `oldCsvRows`), `{ op: "DROP", count: number }` (`count >= 1`, discard `count` rows from `oldCsvRows`), or `{ op: "ADD", rows: string[] }` (`rows.length >= 1`, append `rows`), coalescing consecutive commands of the same `op`.',
      '- Executing `deltaScript` sequentially against `oldCsvRows` must produce `newCsvRows` identically with `sum(DROP.count) + sum(ADD.rows.length) === rowEditDistance` and `sum(SKIP.count) === unchangedRows`.',
    ].join('\n'),
    oracleCode: `function buildCsvPositionalDelta(oldCsvRows, newCsvRows) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(oldCsvRows, newCsvRows, (u, v) => u === v);
  const deltaScript = [];
  let unchangedRows = 0;

  for (let i = 0; i < steps.length; i++) {
    const [kind, , ni] = steps[i];
    if (kind === 0) {
      unchangedRows++;
      if (deltaScript.length && deltaScript[deltaScript.length - 1].op === 'SKIP') deltaScript[deltaScript.length - 1].count++;
      else deltaScript.push({ op: 'SKIP', count: 1 });
    } else if (kind === 1) {
      if (deltaScript.length && deltaScript[deltaScript.length - 1].op === 'DROP') deltaScript[deltaScript.length - 1].count++;
      else deltaScript.push({ op: 'DROP', count: 1 });
    } else {
      const row = newCsvRows[ni];
      if (deltaScript.length && deltaScript[deltaScript.length - 1].op === 'ADD') deltaScript[deltaScript.length - 1].rows.push(row);
      else deltaScript.push({ op: 'ADD', rows: [row] });
    }
  }

  return { rowEditDistance: editDistance, unchangedRows, deltaScript };
}`,
    naiveCode: `function buildCsvPositionalDelta(oldCsvRows, newCsvRows) {
  const N = oldCsvRows.length, M = newCsvRows.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * (M + 1) + j] = oldCsvRows[i - 1] === newCsvRows[j - 1]
        ? dp[(i - 1) * (M + 1) + j - 1] + 1
        : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  const lcs = dp[N * (M + 1) + M];
  return { rowEditDistance: N + M - 2 * lcs, unchangedRows: lcs, deltaScript: [] };
}`,
    verifierSource: `((buildCsvPositionalDelta) => {
      function execCsv(oldRows, script) {
        const out = [];
        let i = 0, edits = 0, skips = 0, prev = '';
        for (const cmd of script) {
          if (cmd.op === prev) throw new Error('[RoundtripReplayMismatch] Uncoalesced op ' + cmd.op);
          prev = cmd.op;
          if (cmd.op === 'SKIP') {
            for (let k = 0; k < cmd.count; k++) out.push(oldRows[i++]);
            skips += cmd.count;
          } else if (cmd.op === 'DROP') {
            i += cmd.count; edits += cmd.count;
          } else if (cmd.op === 'ADD') {
            out.push(...cmd.rows); edits += cmd.rows.length;
          } else throw new Error('[RoundtripReplayMismatch] Unknown op');
        }
        if (i !== oldRows.length) throw new Error('[RoundtripReplayMismatch] Trailing unconsumed rows');
        return { out, edits, skips };
      }

      const rOld = ['0,hdr', '1,a', '2,b', '3,c', '0,hdr'];
      const rNew = ['0,hdr', '0,hdr', '1,a', '2,b', '3,c'];
      const p1 = buildCsvPositionalDelta(rOld, rNew);
      if (p1.rowEditDistance !== 2 || p1.unchangedRows !== 4) {
        throw new Error('[NonMinimalSesGreedyTrap] CSV greedy trap failed: ' + JSON.stringify(p1));
      }
      const ex1 = execCsv(rOld, p1.deltaScript);
      if (JSON.stringify(ex1.out) !== JSON.stringify(rNew) || ex1.edits !== 2 || ex1.skips !== 4) {
        throw new Error('[RoundtripReplayMismatch] CSV replay failed');
      }

      for (let rep = 0; rep < 12; rep++) {
        const a = Array.from({ length: 8000 }, (_, i) => i + ',val_' + i);
        const b = a.slice();
        b[2] = '2,new_' + rep; b[7997] = '7997,new_' + rep;
        for (let k = 1; k <= 22; k++) b[k * 340] = (k * 340) + ',chg_' + rep + '_' + k;
        const d = buildCsvPositionalDelta(a, b);
        if (d.rowEditDistance !== 48 || d.unchangedRows !== 7976) throw new Error('[NonMinimalSesGreedyTrap] Scale CSV distance wrong');
        const replay = execCsv(a, d.deltaScript);
        if (replay.edits !== 48 || replay.skips !== 7976 || JSON.stringify(replay.out) !== JSON.stringify(b)) throw new Error('[RoundtripReplayMismatch] Scale CSV replay failed');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Content-Defined Chunk Digest Rsync Delta Recipe Builder (`chunk-digest-rsync-delta-builder`)
  // ---------------------------------------------------------------------------
  {
    id: 'chunk-digest-rsync-delta-builder',
    fnName: 'compileChunkSyncRecipe',
    spec: [
      'Implement `compileChunkSyncRecipe(sourceDigests, targetDigests)` in JavaScript (`sourceDigests`, `targetDigests`: `string[]` of chunk hashes up to `8,000` chunks each, `D <= 55` chunk edits).',
      'Compute an **exact Shortest Edit Script (SES)** minimizing `editDistance = deletedSourceChunks + literalInsertedChunks` (maximizing `copiedChunks`), and compile a sequence of transfer commands `commands`:',
      '- Coalesce maximal contiguous `KEEP` runs into `{ cmd: "COPY_RANGE", sourceOffset: number, length: number }` (`length >= 1`, referencing `sourceDigests.slice(sourceOffset, sourceOffset + length)`).',
      '- Coalesce maximal contiguous `INSERT` runs into `{ cmd: "LITERAL_CHUNKS", digests: string[] }` (`digests.length >= 1`). (`DELETE` steps advance the source cursor without emitting a transfer command; note that if a `DELETE` separates two `KEEP` runs at non-contiguous `sourceOffset`s, they MUST remain two separate `COPY_RANGE` commands!)',
      'Return `{ editDistance: number, copiedChunks: number, transferredChunks: number, commands }`.',
    ].join('\n'),
    oracleCode: `function compileChunkSyncRecipe(sourceDigests, targetDigests) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(sourceDigests, targetDigests, (u, v) => u === v);
  const commands = [];
  let copiedChunks = 0;
  let transferredChunks = 0;

  for (let i = 0; i < steps.length; i++) {
    const [kind, si, ti] = steps[i];
    if (kind === 0) {
      copiedChunks++;
      const last = commands[commands.length - 1];
      if (last && last.cmd === 'COPY_RANGE' && last.sourceOffset + last.length === si) {
        last.length++;
      } else {
        commands.push({ cmd: 'COPY_RANGE', sourceOffset: si, length: 1 });
      }
    } else if (kind === 2) {
      transferredChunks++;
      const d = targetDigests[ti];
      const last = commands[commands.length - 1];
      if (last && last.cmd === 'LITERAL_CHUNKS') {
        last.digests.push(d);
      } else {
        commands.push({ cmd: 'LITERAL_CHUNKS', digests: [d] });
      }
    }
  }

  return { editDistance, copiedChunks, transferredChunks, commands };
}`,
    naiveCode: `function compileChunkSyncRecipe(sourceDigests, targetDigests) {
  const N = sourceDigests.length, M = targetDigests.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * (M + 1) + j] = sourceDigests[i - 1] === targetDigests[j - 1]
        ? dp[(i - 1) * (M + 1) + j - 1] + 1
        : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  const lcs = dp[N * (M + 1) + M];
  return { editDistance: N + M - 2 * lcs, copiedChunks: lcs, transferredChunks: M - lcs, commands: [] };
}`,
    verifierSource: `((compileChunkSyncRecipe) => {
      function replaySync(src, cmds) {
        const out = [];
        let copied = 0, xfer = 0, cursor = 0;
        for (const c of cmds) {
          if (c.cmd === 'COPY_RANGE') {
            if (!Number.isInteger(c.sourceOffset) || !Number.isInteger(c.length) ||
                c.sourceOffset < cursor || c.sourceOffset + c.length > src.length || c.length < 1) {
              throw new Error('[RoundtripReplayMismatch] Invalid COPY_RANGE bounds');
            }
            out.push(...src.slice(c.sourceOffset, c.sourceOffset + c.length));
            cursor = c.sourceOffset + c.length;
            copied += c.length;
          } else if (c.cmd === 'LITERAL_CHUNKS') {
            out.push(...c.digests);
            xfer += c.digests.length;
          } else throw new Error('[RoundtripReplayMismatch] Unknown cmd');
        }
        return { out, copied, xfer };
      }

      // Delete middle chunk 'h2' -> MUST split COPY_RANGE [0,2) and [3,2), plus greedy duplicate 'h0' trap:
      const src1 = ['h0', 'h1', 'h2', 'h3', 'h4', 'h0'];
      const tgt1 = ['h0', 'h0', 'h1', 'h3', 'h4'];
      // Kept: h0, h1, h3, h4 (4). Deleted: h2, trailing h0 (2). Inserted: h0 (1) => editDistance = 3!
      const r1 = compileChunkSyncRecipe(src1, tgt1);
      if (r1.editDistance !== 3 || r1.copiedChunks !== 4 || r1.transferredChunks !== 1) {
        throw new Error('[NonMinimalSesGreedyTrap] Rsync SES wrong: ' + JSON.stringify(r1));
      }
      const rep1 = replaySync(src1, r1.commands);
      if (rep1.copied !== 4 || rep1.xfer !== 1 || JSON.stringify(rep1.out) !== JSON.stringify(tgt1)) {
        throw new Error('[RoundtripReplayMismatch] Rsync replay mismatch');
      }

      for (let rep = 0; rep < 12; rep++) {
        const s = Array.from({ length: 8000 }, (_, i) => 'sha_' + i);
        const t = s.slice();
        t[3] = 'lit_top_' + rep; t[7995] = 'lit_bot_' + rep;
        for (let k = 1; k <= 22; k++) t[k * 340] = 'lit_' + rep + '_' + k;
        const rec = compileChunkSyncRecipe(s, t);
        if (rec.editDistance !== 48 || rec.copiedChunks !== 7976 || rec.transferredChunks !== 24) {
          throw new Error('[NonMinimalSesGreedyTrap] Scale rsync distance wrong');
        }
        const replay = replaySync(s, rec.commands);
        if (replay.copied !== 7976 || replay.xfer !== 24 || JSON.stringify(replay.out) !== JSON.stringify(t)) {
          throw new Error('[RoundtripReplayMismatch] Scale rsync replay failed');
        }
      }
      return true;
    })`,
  },
];
