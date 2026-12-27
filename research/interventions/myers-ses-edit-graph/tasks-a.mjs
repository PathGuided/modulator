// Shared clean Myers SES helper embedded inside each task's self-contained oracleCode:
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
        midRev.push([2, pre + x, pre + y]); // INSERT b[pre + y]
      } else {
        x = x - 1;
        midRev.push([1, pre + x, pre + y]); // DELETE a[pre + x]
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

// The two script APIs use different names for the edited values.
const CHECK_SCRIPT = `function checkScript(src, target, script, distance, field) {
  let i = 0, j = 0, edits = 0, previous;
  function mismatch() { throw new Error('[RoundtripReplayMismatch] Invalid script or edit cost'); }
  if (!Array.isArray(script)) mismatch();
  for (const run of script) {
    if (run.op === previous) mismatch();
    previous = run.op;
    if (run.op === 'KEEP') {
      if (!Number.isInteger(run.count) || run.count < 1 ||
          i + run.count > src.length || j + run.count > target.length) mismatch();
      for (let k = 0; k < run.count; k++) {
        if (src[i++] !== target[j++]) mismatch();
      }
    } else {
      const values = run[field];
      if (!Array.isArray(values) || !values.length) mismatch();
      edits += values.length;
      for (const v of values) {
        if (run.op === 'DELETE') {
          if (i >= src.length || src[i++] !== v) mismatch();
        } else if (run.op === 'INSERT') {
          if (j >= target.length || target[j++] !== v) mismatch();
        } else mismatch();
      }
    }
  }
  if (i !== src.length || j !== target.length || edits !== distance) mismatch();
}`;

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Unified Context Hunk Diff Generator (`unified-context-hunk-diff-generator`)
  // ---------------------------------------------------------------------------
  {
    id: 'unified-context-hunk-diff-generator',
    fnName: 'buildUnifiedDiffHunks',
    spec: [
      'Implement `buildUnifiedDiffHunks(oldLines, newLines, contextRadius = 3)` in JavaScript (`oldLines`, `newLines`: `string[]` up to `8,000` lines each with `D <= 55` edits; `contextRadius >= 0` integer).',
      '1. Compute an **exact Shortest Edit Script (SES)** transforming `oldLines` into `newLines` using only `" "` (unchanged line), `"-"` (delete line from `oldLines`), and `"+"` (insert line from `newLines`), minimizing `editDistance = totalDeletes + totalInserts` (greedy lookahead heuristics that over-edit are invalid; avoid allocating 8,000 x 8,000 2D DP tables).',
      '2. If `editDistance === 0`, return `{ editDistance: 0, hunks: [] }`.',
      '3. Otherwise group edits into standard unified diff hunks including up to `contextRadius` unchanged `" "` lines before and after each edit, merging adjacent hunks whenever the unchanged gap between two edits has length `<= 2 * contextRadius`.',
      '4. For each hunk, report 1-based start coordinates (`oldStart1`, `newStart1`; if `oldCount === 0` or `newCount === 0`, use the 1-based insertion point or `0` when empty at start, and set `oldCount` = count of `" "` + `"-"` lines in hunk, `newCount` = count of `" "` + `"+"` lines in hunk) and `lines: Array<{ tag: " " | "-" | "+", text: string }>`, plus `oldStart0` and `newStart0` (0-based start offsets in `oldLines` and `newLines` where the hunk begins!).',
      'Return `{ editDistance: number, hunks: Array<{ oldStart0: number, oldCount: number, newStart0: number, newCount: number, lines: Array<{ tag: " " | "-" | "+", text: string }> }> }`.',
    ].join('\n'),
    oracleCode: `function buildUnifiedDiffHunks(oldLines, newLines, contextRadius = 3) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(oldLines, newLines, (u, v) => u === v);
  if (editDistance === 0) return { editDistance: 0, hunks: [] };

  const editIdxs = [];
  for (let i = 0; i < steps.length; i++) if (steps[i][0] !== 0) editIdxs.push(i);

  const groups = [];
  let gLo = Math.max(0, editIdxs[0] - contextRadius);
  let gHi = Math.min(steps.length - 1, editIdxs[0] + contextRadius);

  for (let e = 1; e < editIdxs.length; e++) {
    const lo = Math.max(0, editIdxs[e] - contextRadius);
    const hi = Math.min(steps.length - 1, editIdxs[e] + contextRadius);
    if (lo <= gHi + 1) {
      if (hi > gHi) gHi = hi;
    } else {
      groups.push([gLo, gHi]);
      gLo = lo;
      gHi = hi;
    }
  }
  groups.push([gLo, gHi]);

  const hunks = groups.map(([lo, hi]) => {
    const lines = [];
    let oldCount = 0, newCount = 0;
    const oldStart0 = steps[lo][1];
    const newStart0 = steps[lo][2];
    for (let i = lo; i <= hi; i++) {
      const [kind, oi, ni] = steps[i];
      if (kind === 0) {
        lines.push({ tag: ' ', text: oldLines[oi] });
        oldCount++; newCount++;
      } else if (kind === 1) {
        lines.push({ tag: '-', text: oldLines[oi] });
        oldCount++;
      } else {
        lines.push({ tag: '+', text: newLines[ni] });
        newCount++;
      }
    }
    return { oldStart0, oldCount, newStart0, newCount, lines };
  });

  return { editDistance, hunks };
}`,
    naiveCode: `function buildUnifiedDiffHunks(oldLines, newLines, contextRadius = 3) {
  const N = oldLines.length, M = newLines.length;
  const dp = Array.from({ length: N + 1 }, () => new Int32Array(M + 1));
  for (let i = N - 1; i >= 0; i--) {
    for (let j = M - 1; j >= 0; j--) {
      dp[i][j] = oldLines[i] === newLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  return { editDistance: N + M - 2 * dp[0][0], hunks: [] };
}`,
    verifierSource: `((buildUnifiedDiffHunks) => {
      function applyHunks(oldLines, hunks) {
        const out = [];
        let curOld = 0, edits = 0;
        for (const h of hunks) {
          if (h.oldStart0 < curOld) throw new Error('[RoundtripReplayMismatch] Overlapping hunk oldStart0');
          while (curOld < h.oldStart0) out.push(oldLines[curOld++]);
          if (out.length !== h.newStart0) throw new Error('[RoundtripReplayMismatch] newStart0 mismatch');
          let oc = 0, nc = 0;
          for (const ln of h.lines) {
            if (ln.tag === ' ') {
              if (oldLines[curOld] !== ln.text) throw new Error('[RoundtripReplayMismatch] Context mismatch');
              out.push(ln.text); curOld++; oc++; nc++;
            } else if (ln.tag === '-') {
              if (oldLines[curOld] !== ln.text) throw new Error('[RoundtripReplayMismatch] Delete mismatch');
              curOld++; oc++; edits++;
            } else if (ln.tag === '+') {
              out.push(ln.text); nc++; edits++;
            } else throw new Error('[RoundtripReplayMismatch] Bad tag');
          }
          if (oc !== h.oldCount || nc !== h.newCount) throw new Error('[RoundtripReplayMismatch] Hunk count mismatch');
        }
        while (curOld < oldLines.length) out.push(oldLines[curOld++]);
        return { out, edits };
      }

      if (buildUnifiedDiffHunks(['a', 'b'], ['a', 'b'], 2).hunks.length !== 0) {
        throw new Error('[RoundtripReplayMismatch] Identical inputs must yield empty hunks');
      }

      // Adversarial greedy-lookahead trap:
      const a1 = ['}', 'let x = 1;', 'let y = 2;', 'let z = 3;', 'return x+y+z;', '}'];
      const b1 = ['}', '}', 'let x = 1;', 'let y = 2;', 'let z = 3;', 'return x+y+z;'];
      const r1 = buildUnifiedDiffHunks(a1, b1, 1);
      const rep1 = applyHunks(a1, r1.hunks);
      if (JSON.stringify(rep1.out) !== JSON.stringify(b1) || rep1.edits !== r1.editDistance) {
        throw new Error('[RoundtripReplayMismatch] Replay failed on brace trap');
      }
      if (r1.editDistance !== 2) {
        throw new Error('[NonMinimalSesGreedyTrap] Expected editDistance=2, got ' + r1.editDistance);
      }

      // Context hunk separation test (gap of 5 unchanged lines with contextRadius = 1 -> 2 distinct hunks!):
      const a2 = ['0','1','2','3','4','5','6','7'];
      const b2 = ['X','1','2','3','4','5','6','Y'];
      const r2 = buildUnifiedDiffHunks(a2, b2, 1);
      if (r2.hunks.length !== 2 || JSON.stringify(applyHunks(a2, r2.hunks).out) !== JSON.stringify(b2)) {
        throw new Error('[RoundtripReplayMismatch] Expected 2 separated hunks at ctx=1');
      }

      // Scale gate: 12 diffs of 8,000-line files with D = 48 untrimmable edits!
      for (let rep = 0; rep < 12; rep++) {
        const oa = new Array(8000), nb = new Array(8000);
        for (let i = 0; i < 8000; i++) { const s = 'src_' + i; oa[i] = s; nb[i] = s; }
        nb[4] = 'hdr_' + rep; nb[7995] = 'ftr_' + rep;
        for (let k = 1; k <= 22; k++) nb[k * 340] = 'mod_' + rep + '_' + k;
        const d = buildUnifiedDiffHunks(oa, nb, 2);
        if (d.editDistance !== 48) throw new Error('[NonMinimalSesGreedyTrap] Scale editDistance ' + d.editDistance);
        const chk = applyHunks(oa, d.hunks);
        if (chk.edits !== 48 || JSON.stringify(chk.out) !== JSON.stringify(nb)) {
          throw new Error('[RoundtripReplayMismatch] Scale replay failed');
        }
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Reversible Bidirectional Patch Codec (`reversible-bidirectional-patch-codec`)
  // ---------------------------------------------------------------------------
  {
    id: 'reversible-bidirectional-patch-codec',
    fnName: 'compileReversiblePatch',
    spec: [
      'Implement `compileReversiblePatch(oldItems, newItems)` in JavaScript (`oldItems`, `newItems`: `string[]` up to `8,000` elements each, `D <= 55` edits).',
      'Compute an **exact Shortest Edit Script (SES)** (`editDistance = totalDeletes + totalInserts` strictly minimal) and return `{ editDistance: number, forwardScript: RunOp[], reverseScript: RunOp[] }` where:',
      '- Each `RunOp` is `{ op: "KEEP", count: number }` (`count >= 1`) or `{ op: "DELETE", items: string[] }` (`items.length >= 1`) or `{ op: "INSERT", items: string[] }` (`items.length >= 1`), with consecutive operations of the same `op` coalesced into a single `RunOp`.',
      '- Replaying `forwardScript` on `oldItems` produces `newItems` (verifying `DELETE` items match the consumed `oldItems` elements) with edit count `editDistance`.',
      '- Replaying `reverseScript` on `newItems` produces `oldItems` (verifying `DELETE` items match the consumed `newItems` elements) with the exact same `editDistance`.',
    ].join('\n'),
    oracleCode: `function compileReversiblePatch(oldItems, newItems) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(oldItems, newItems, (u, v) => u === v);

  function coalesce(invert) {
    const out = [];
    for (let i = 0; i < steps.length; i++) {
      const [kind, oi, ni] = steps[i];
      if (kind === 0) {
        if (out.length && out[out.length - 1].op === 'KEEP') out[out.length - 1].count++;
        else out.push({ op: 'KEEP', count: 1 });
      } else if ((!invert && kind === 1) || (invert && kind === 2)) {
        const val = !invert ? oldItems[oi] : newItems[ni];
        if (out.length && out[out.length - 1].op === 'DELETE') out[out.length - 1].items.push(val);
        else out.push({ op: 'DELETE', items: [val] });
      } else {
        const val = !invert ? newItems[ni] : oldItems[oi];
        if (out.length && out[out.length - 1].op === 'INSERT') out[out.length - 1].items.push(val);
        else out.push({ op: 'INSERT', items: [val] });
      }
    }
    return out;
  }

  return {
    editDistance,
    forwardScript: coalesce(false),
    reverseScript: coalesce(true),
  };
}`,
    naiveCode: `function compileReversiblePatch(oldItems, newItems) {
  const N = oldItems.length, M = newItems.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * (M + 1) + j] = oldItems[i - 1] === newItems[j - 1]
        ? dp[(i - 1) * (M + 1) + j - 1] + 1
        : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  return { editDistance: N + M - 2 * dp[N * (M + 1) + M], forwardScript: [], reverseScript: [] };
}`,
    verifierSource: `((compileReversiblePatch) => {
      ${CHECK_SCRIPT}

      const a = ['X', 'A', 'B', 'C', 'D', 'X'];
      const b = ['X', 'X', 'A', 'B', 'C', 'D'];
      const p1 = compileReversiblePatch(a, b);
      if (p1.editDistance !== 2) throw new Error('[NonMinimalSesGreedyTrap] Expected 2, got ' + p1.editDistance);
      checkScript(a, b, p1.forwardScript, 2, 'items');
      checkScript(b, a, p1.reverseScript, 2, 'items');

      for (let rep = 0; rep < 12; rep++) {
        const s1 = new Array(8000), s2 = new Array(8000);
        for (let i = 0; i < 8000; i++) { const v = 'item_' + i; s1[i] = v; s2[i] = v; }
        s2[3] = 'head_' + rep; s2[7996] = 'tail_' + rep;
        for (let k = 1; k <= 22; k++) s2[k * 340] = 'patch_' + rep + '_' + k;
        const p = compileReversiblePatch(s1, s2);
        if (p.editDistance !== 48) throw new Error('[NonMinimalSesGreedyTrap] Scale distance ' + p.editDistance);
        checkScript(s1, s2, p.forwardScript, 48, 'items');
        checkScript(s2, s1, p.reverseScript, 48, 'items');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Bounded Edit-Budget Early-Abort Differ (`bounded-threshold-early-abort-differ`)
  // ---------------------------------------------------------------------------
  {
    id: 'bounded-threshold-early-abort-differ',
    fnName: 'diffWithinEditBudget',
    spec: [
      'Implement `diffWithinEditBudget(seqA, seqB, maxEdits)` in JavaScript (`seqA`, `seqB`: `string[]` up to `8,000` elements each; `0 <= maxEdits <= 80` integer).',
      '- Let `D` be the exact minimal insertion+deletion edit distance between `seqA` and `seqB`.',
      '- If `D > maxEdits`, abort early in `O((N + M) * maxEdits)` time (even when `seqA` and `seqB` are completely unrelated 8,000-element arrays with `D = 16,000`!) and return `{ withinBudget: false, editDistance: null, script: null }`.',
      '- If `D <= maxEdits`, return `{ withinBudget: true, editDistance: D, script: Array<{ op: "KEEP", count: number } | { op: "DELETE", values: string[] } | { op: "INSERT", values: string[] }> }` coalescing consecutive identical operations so replaying `script` on `seqA` yields `seqB`.',
    ].join('\n'),
    oracleCode: `function diffWithinEditBudget(seqA, seqB, maxEdits) {
  ${MYERS_CORE}
  const res = myersSteps(seqA, seqB, (u, v) => u === v, maxEdits);
  if (res === null) return { withinBudget: false, editDistance: null, script: null };

  const script = [];
  for (let i = 0; i < res.steps.length; i++) {
    const [kind, ai, bi] = res.steps[i];
    if (kind === 0) {
      if (script.length && script[script.length - 1].op === 'KEEP') script[script.length - 1].count++;
      else script.push({ op: 'KEEP', count: 1 });
    } else if (kind === 1) {
      const v = seqA[ai];
      if (script.length && script[script.length - 1].op === 'DELETE') script[script.length - 1].values.push(v);
      else script.push({ op: 'DELETE', values: [v] });
    } else {
      const v = seqB[bi];
      if (script.length && script[script.length - 1].op === 'INSERT') script[script.length - 1].values.push(v);
      else script.push({ op: 'INSERT', values: [v] });
    }
  }
  return { withinBudget: true, editDistance: res.editDistance, script };
}`,
    naiveCode: `function diffWithinEditBudget(seqA, seqB, maxEdits) {
  const N = seqA.length, M = seqB.length;
  const dp = new Int32Array((N + 1) * (M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * (M + 1) + j] = seqA[i - 1] === seqB[j - 1]
        ? dp[(i - 1) * (M + 1) + j - 1] + 1
        : Math.max(dp[(i - 1) * (M + 1) + j], dp[i * (M + 1) + j - 1]);
    }
  }
  const d = N + M - 2 * dp[N * (M + 1) + M];
  return d <= maxEdits ? { withinBudget: true, editDistance: d, script: [] } : { withinBudget: false, editDistance: null, script: null };
}`,
    verifierSource: `((diffWithinEditBudget) => {
      ${CHECK_SCRIPT}
      function checkAbort(result) {
        if (result.withinBudget !== false || result.editDistance !== null || result.script !== null) {
          throw new Error('[NonMinimalSesGreedyTrap] Invalid over-budget result');
        }
      }
      const a = ['P','Q','R','S','P'];
      const b = ['P','P','Q','R','S'];
      checkAbort(diffWithinEditBudget(a, b, 1));
      const ok = diffWithinEditBudget(a, b, 2);
      if (ok.withinBudget !== true || ok.editDistance !== 2) {
        throw new Error('[NonMinimalSesGreedyTrap] Expected withinBudget=true at maxEdits=2');
      }

      checkScript(a, b, ok.script, 2, 'values');

      // Scale gate A: 10 completely unrelated 8,000-element sequences (D = 16,000) with maxEdits = 40 must abort within the verifier timeout.
      for (let rep = 0; rep < 10; rep++) {
        const u = Array.from({ length: 8000 }, (_, i) => 'left_' + rep + '_' + i);
        const v = Array.from({ length: 8000 }, (_, i) => 'right_' + rep + '_' + i);
        checkAbort(diffWithinEditBudget(u, v, 40));
      }

      // Scale gate B: 10 pairs of 8,000-element sequences with D = 44 <= maxEdits = 50!
      for (let rep = 0; rep < 10; rep++) {
        const u = Array.from({ length: 8000 }, (_, i) => 'k_' + i);
        const v = u.slice();
        v[2] = 'h_' + rep; v[7997] = 't_' + rep;
        for (let k = 1; k <= 20; k++) v[k * 350] = 'm_' + rep + '_' + k;
        const r = diffWithinEditBudget(u, v, 50);
        if (r.withinBudget !== true || r.editDistance !== 44) {
          throw new Error('[RoundtripReplayMismatch] Expected D=44 within budget');
        }
        checkScript(u, v, r.script, 44, 'values');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Multi-Commit Git-Blame Line Attribution Engine (`git-blame-commit-history-tracker`)
  // ---------------------------------------------------------------------------
  {
    id: 'git-blame-commit-history-tracker',
    fnName: 'computeCommitLineBlame',
    spec: [
      'Implement `computeCommitLineBlame(commits)` in JavaScript (`commits`: non-empty array of `{ revId: string, lines: string[] }`, up to `13` sequential commits of `8,000` lines each with `D <= 48` edits per commit).',
      '- At commit `0`, line `i` (`0 <= i < commits[0].lines.length`) has attribution `{ revId: commits[0].revId, originLineIndex: i, text: commits[0].lines[i] }`.',
      '- At each subsequent commit `t` (`1 <= t < commits.length`), compute an **exact Shortest Edit Script (SES)** between `commits[t - 1].lines` and `commits[t].lines` (accumulating `totalHistoryEdits += stepEditDistance`):',
      '  * Every `KEEP` line inherits its exact `{ revId, originLineIndex, text }` attribution from `commits[t - 1]`.',
      '  * Every `INSERT` line at 0-based index `j` in `commits[t].lines` receives fresh attribution `{ revId: commits[t].revId, originLineIndex: j, text: commits[t].lines[j] }`.',
      '- Return `{ totalHistoryEdits: number, finalBlame: Array<{ revId: string, originLineIndex: number, text: string }> }`.',
    ].join('\n'),
    oracleCode: `function computeCommitLineBlame(commits) {
  ${MYERS_CORE}
  let blame = commits[0].lines.map((text, i) => ({
    revId: commits[0].revId,
    originLineIndex: i,
    text,
  }));
  let totalHistoryEdits = 0;

  for (let t = 1; t < commits.length; t++) {
    const prevLines = commits[t - 1].lines;
    const curLines = commits[t].lines;
    const revId = commits[t].revId;
    const { editDistance, steps } = myersSteps(prevLines, curLines, (u, v) => u === v);
    totalHistoryEdits = totalHistoryEdits + editDistance;
    const nextBlame = [];
    for (let s = 0; s < steps.length; s++) {
      const [kind, oi, ni] = steps[s];
      if (kind === 0) {
        nextBlame.push(blame[oi]);
      } else if (kind === 2) {
        nextBlame.push({ revId, originLineIndex: ni, text: curLines[ni] });
      }
    }
    blame = nextBlame;
  }

  return { totalHistoryEdits, finalBlame: blame };
}`,
    naiveCode: `function computeCommitLineBlame(commits) {
  let total = 0;
  for (let t = 1; t < commits.length; t++) {
    const a = commits[t - 1].lines, b = commits[t].lines;
    const dp = new Int32Array((a.length + 1) * (b.length + 1));
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i * (b.length + 1) + j] = a[i - 1] === b[j - 1]
          ? dp[(i - 1) * (b.length + 1) + j - 1] + 1
          : Math.max(dp[(i - 1) * (b.length + 1) + j], dp[i * (b.length + 1) + j - 1]);
      }
    }
    total += a.length + b.length - 2 * dp[a.length * (b.length + 1) + b.length];
  }
  return { totalHistoryEdits: total, finalBlame: [] };
}`,
    verifierSource: `((computeCommitLineBlame) => {
      const c0 = { revId: 'r0', lines: ['fn main() {', '  init();', '  work();', '}'] };
      const c1 = { revId: 'r1', lines: ['// header', 'fn main() {', '  work();', '  cleanup();', '}'] }; // +header, -init, +cleanup => D=3
      const c2 = { revId: 'r2', lines: ['// header', 'fn main() {', '  work();', '}'] }; // -cleanup => D=1
      const res1 = computeCommitLineBlame([c0, c1, c2]);
      if (res1.totalHistoryEdits !== 4 || res1.finalBlame.length !== 4) {
        throw new Error('[NonMinimalSesGreedyTrap] Small blame failed: ' + JSON.stringify(res1));
      }
      if (
        res1.finalBlame[0].revId !== 'r1' || res1.finalBlame[0].originLineIndex !== 0 ||
        res1.finalBlame[2].revId !== 'r0' || res1.finalBlame[2].originLineIndex !== 2
      ) {
        throw new Error('[RoundtripReplayMismatch] Blame origin mismatch: ' + JSON.stringify(res1.finalBlame));
      }

      // Adversarial repeated-token SES check:
      const g0 = { revId: 'g0', lines: ['END', 'L1', 'L2', 'L3', 'END'] };
      const g1 = { revId: 'g1', lines: ['END', 'END', 'L1', 'L2', 'L3'] };
      if (computeCommitLineBlame([g0, g1]).totalHistoryEdits !== 2) {
        throw new Error('[NonMinimalSesGreedyTrap] Greedy blame trap failed');
      }

      // Scale gate: 13 commits (12 transitions) of 8,000 lines with D = 40 untrimmable edits each!
      const history = [{ revId: 'c0', lines: Array.from({ length: 8000 }, (_, i) => 'base_' + i) }];
      for (let t = 1; t <= 12; t++) {
        const nxt = history[t - 1].lines.slice();
        nxt[2 + t] = 'top_' + t;
        nxt[7995 - t] = 'bot_' + t;
        for (let k = 1; k <= 18; k++) nxt[k * 400 + t] = 'chg_' + t + '_' + k;
        history.push({ revId: 'c' + t, lines: nxt });
      }
      // Each replacement is unique and stays at the same index.
      const expected = history[12].lines.map((text, i) => ({
        text, revId: history.find(commit => commit.lines[i] === text).revId,
      }));
      const res2 = computeCommitLineBlame(history);
      if (res2.totalHistoryEdits !== 12 * 40 || res2.finalBlame.length !== expected.length ||
          expected.some(({ text, revId }, i) => res2.finalBlame[i].text !== text ||
            res2.finalBlame[i].revId !== revId || res2.finalBlame[i].originLineIndex !== i)) {
        throw new Error('[RoundtripReplayMismatch] Scale blame failed: ' + res2.totalHistoryEdits);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Prose Token Inline Change Coalescer (`prose-token-inline-change-coalescer`)
  // ---------------------------------------------------------------------------
  {
    id: 'prose-token-inline-change-coalescer',
    fnName: 'highlightTokenChanges',
    spec: [
      'Implement `highlightTokenChanges(oldTokens, newTokens)` in JavaScript (`oldTokens`, `newTokens`: `string[]` up to `8,000` tokens each, `D <= 55` edits).',
      '1. Compute an **exact Shortest Edit Script (SES)** (`editDistance = deletedTokenCount + insertedTokenCount` strictly minimal).',
      '2. Partition the edit script into alternating maximal contiguous unchanged blocks and maximal contiguous non-`KEEP` edit blocks:',
      '   - Each maximal contiguous `KEEP` block emits `{ kind: "UNCHANGED", tokens: string[] }`.',
      '   - Each maximal contiguous non-`KEEP` block collects all deleted tokens `removed` (in `oldTokens` order) and all inserted tokens `added` (in `newTokens` order):',
      '     * If `removed.length === 0`, emit `{ kind: "ADDED", tokens: added }`.',
      '     * If `added.length === 0`, emit `{ kind: "REMOVED", tokens: removed }`.',
      '     * If both `removed.length > 0` and `added.length > 0`, emit `{ kind: "REPLACED", removed, added }`.',
      'Return `{ editDistance: number, spans: Array<...> }`.',
    ].join('\n'),
    oracleCode: `function highlightTokenChanges(oldTokens, newTokens) {
  ${MYERS_CORE}
  const { editDistance, steps } = myersSteps(oldTokens, newTokens, (u, v) => u === v);
  const spans = [];
  let i = 0;
  while (i < steps.length) {
    if (steps[i][0] === 0) {
      const tokens = [];
      while (i < steps.length && steps[i][0] === 0) {
        tokens.push(oldTokens[steps[i][1]]);
        i++;
      }
      spans.push({ kind: 'UNCHANGED', tokens });
    } else {
      const removed = [], added = [];
      while (i < steps.length && steps[i][0] !== 0) {
        if (steps[i][0] === 1) removed.push(oldTokens[steps[i][1]]);
        else added.push(newTokens[steps[i][2]]);
        i++;
      }
      if (removed.length === 0) spans.push({ kind: 'ADDED', tokens: added });
      else if (added.length === 0) spans.push({ kind: 'REMOVED', tokens: removed });
      else spans.push({ kind: 'REPLACED', removed, added });
    }
  }
  return { editDistance, spans };
}`,
    naiveCode: `function highlightTokenChanges(oldTokens, newTokens) {
  // Greedy indexOf lookahead heuristic (fails SES minimality!):
  const spans = [];
  let i = 0, j = 0, dist = 0;
  while (i < oldTokens.length && j < newTokens.length) {
    if (oldTokens[i] === newTokens[j]) {
      spans.push({ kind: 'UNCHANGED', tokens: [oldTokens[i]] });
      i++; j++;
    } else {
      const nextInOld = oldTokens.indexOf(newTokens[j], i);
      if (nextInOld !== -1) {
        const rem = oldTokens.slice(i, nextInOld);
        dist += rem.length;
        spans.push({ kind: 'REMOVED', tokens: rem });
        i = nextInOld;
      } else {
        spans.push({ kind: 'ADDED', tokens: [newTokens[j]] });
        dist++; j++;
      }
    }
  }
  if (i < oldTokens.length) { dist += oldTokens.length - i; spans.push({ kind: 'REMOVED', tokens: oldTokens.slice(i) }); }
  if (j < newTokens.length) { dist += newTokens.length - j; spans.push({ kind: 'ADDED', tokens: newTokens.slice(j) }); }
  return { editDistance: dist, spans };
}`,
    verifierSource: `((highlightTokenChanges) => {
      function reconstruct(spans) {
        const oldOut = [], newOut = [];
        let dist = 0;
        for (const s of spans) {
          if (s.kind === 'UNCHANGED') { oldOut.push(...s.tokens); newOut.push(...s.tokens); }
          else if (s.kind === 'ADDED') { newOut.push(...s.tokens); dist += s.tokens.length; }
          else if (s.kind === 'REMOVED') { oldOut.push(...s.tokens); dist += s.tokens.length; }
          else if (s.kind === 'REPLACED') {
            oldOut.push(...s.removed); newOut.push(...s.added);
            dist += s.removed.length + s.added.length;
          } else throw new Error('[RoundtripReplayMismatch] Unknown span kind');
        }
        return { oldOut, newOut, dist };
      }

      // Greedy trap: ['the', 'fast', 'brown', 'fox', 'jumps', 'the'] -> ['the', 'the', 'fast', 'brown', 'fox', 'jumps']
      // Also test REPLACED coalescing:
      const a1 = ['the', 'fast', 'brown', 'fox', 'jumps', 'the'];
      const b1 = ['the', 'the', 'quick', 'brown', 'fox', 'jumps'];
      // SES: + 'the' before 'fast' (+1), replace 'fast'->'quick' (-1,+1), - trailing 'the' (-1) => D = 4!
      const r1 = highlightTokenChanges(a1, b1);
      const rec1 = reconstruct(r1.spans);
      if (JSON.stringify(rec1.oldOut) !== JSON.stringify(a1) || JSON.stringify(rec1.newOut) !== JSON.stringify(b1) || rec1.dist !== r1.editDistance) {
        throw new Error('[RoundtripReplayMismatch] Token span reconstruction failed');
      }
      if (r1.editDistance !== 4) {
        throw new Error('[NonMinimalSesGreedyTrap] Expected editDistance=4, got ' + r1.editDistance);
      }

      for (let rep = 0; rep < 12; rep++) {
        const t1 = Array.from({ length: 8000 }, (_, i) => 'w_' + i);
        const t2 = t1.slice();
        t2[3] = 'a_' + rep; t2[7996] = 'z_' + rep;
        for (let k = 1; k <= 22; k++) t2[k * 340] = 'r_' + rep + '_' + k;
        const d = highlightTokenChanges(t1, t2);
        if (d.editDistance !== 48) throw new Error('[NonMinimalSesGreedyTrap] Scale distance ' + d.editDistance);
        const rc = reconstruct(d.spans);
        if (rc.dist !== 48 || JSON.stringify(rc.oldOut) !== JSON.stringify(t1) || JSON.stringify(rc.newOut) !== JSON.stringify(t2)) throw new Error('[RoundtripReplayMismatch] Scale replay failed');
      }
      return true;
    })`,
  },
];
