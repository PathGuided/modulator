// Multi-file in-memory ESM workspace sandbox & $0-LLM Zeller (1999) green-checkpoint
// transition hunk delta transform for Study BF-2 (`zeller-green-checkpoint-delta`).
// Maps directly onto PathGuided/modulator's `src/hygiene-checkpoint.mjs`
// (`createGreenCheckpointTracker` & `diffStatFromGreen`, lines 463-554) and
// `src/detectors/universal-build.mjs` (`collectTestChecks`).
import crypto from 'node:crypto';
import {
  normalizePosix,
  parseActionCalls,
  runWorkspaceEntry,
} from '../furnas-fisheye-block-read/runtime.mjs';

export { normalizePosix, parseActionCalls, runWorkspaceEntry };

export function computeTreeSha(filesMap) {
  const hash = crypto.createHash('sha256');
  for (const p of [...filesMap.keys()].sort()) {
    hash.update(p);
    hash.update('\0');
    hash.update(String(filesMap.get(p)).replace(/\r\n?/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

/**
 * Classic Myers/LCS line diff between two line arrays returning `{ op: 'eq'|'del'|'add', line, oldNo, newNo }[]`.
 */
export function diffLines(oldLines, newLines) {
  const n = oldLines.length;
  const m = newLines.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ op: 'eq', line: oldLines[i], oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ op: 'del', line: oldLines[i], oldNo: i + 1, newNo: null });
      i++;
    } else {
      ops.push({ op: 'add', line: newLines[j], oldNo: null, newNo: j + 1 });
      j++;
    }
  }
  while (i < n) {
    ops.push({ op: 'del', line: oldLines[i], oldNo: i + 1, newNo: null });
    i++;
  }
  while (j < m) {
    ops.push({ op: 'add', line: newLines[j], oldNo: null, newNo: j + 1 });
    j++;
  }
  return ops;
}

export function computeDiffStat(baseFilesMap, currentFilesMap) {
  const allPaths = [...new Set([...baseFilesMap.keys(), ...currentFilesMap.keys()])].sort();
  const rows = [];
  let filesChanged = 0;
  let totalIns = 0;
  let totalDel = 0;

  for (const p of allPaths) {
    const oldSrc = (baseFilesMap.get(p) ?? '').replace(/\r\n?/g, '\n');
    const newSrc = (currentFilesMap.get(p) ?? '').replace(/\r\n?/g, '\n');
    if (oldSrc === newSrc) continue;
    const ops = diffLines(
      oldSrc ? oldSrc.split('\n') : [],
      newSrc ? newSrc.split('\n') : [],
    );
    let ins = 0;
    let del = 0;
    for (const o of ops) {
      if (o.op === 'add') ins++;
      else if (o.op === 'del') del++;
    }
    if (ins === 0 && del === 0) continue;
    filesChanged++;
    totalIns += ins;
    totalDel += del;
    const totalChanges = ins + del;
    const barCap = Math.min(20, totalChanges);
    const plusBars = totalChanges > 0 ? Math.round((ins / totalChanges) * barCap) : 0;
    const minusBars = barCap - plusBars;
    rows.push(` ${p.padEnd(38)} | ${String(totalChanges).padStart(3)} ${'+'.repeat(plusBars)}${'-'.repeat(minusBars)}`);
  }

  if (filesChanged === 0) return ' (no working-tree changes)';
  rows.push(` ${filesChanged} file(s) changed, ${totalIns} insertion(s)(+), ${totalDel} deletion(s)(-)`);
  return rows.join('\n');
}

export function computeUnifiedHunkDelta(baseFilesMap, currentFilesMap, contextRadius = 3) {
  const allPaths = [...new Set([...baseFilesMap.keys(), ...currentFilesMap.keys()])].sort();
  const fileBlocks = [];

  for (const p of allPaths) {
    const oldSrc = (baseFilesMap.get(p) ?? '').replace(/\r\n?/g, '\n');
    const newSrc = (currentFilesMap.get(p) ?? '').replace(/\r\n?/g, '\n');
    if (oldSrc === newSrc) continue;

    const oldLines = oldSrc ? oldSrc.split('\n') : [];
    const newLines = newSrc ? newSrc.split('\n') : [];
    if (oldLines.length > 1 && oldLines[oldLines.length - 1] === '') oldLines.pop();
    if (newLines.length > 1 && newLines[newLines.length - 1] === '') newLines.pop();

    const ops = diffLines(oldLines, newLines);
    const changedIdx = [];
    for (let k = 0; k < ops.length; k++) {
      if (ops[k].op !== 'eq') changedIdx.push(k);
    }
    if (changedIdx.length === 0) continue;

    const groups = [];
    let gStart = Math.max(0, changedIdx[0] - contextRadius);
    let gEnd = Math.min(ops.length - 1, changedIdx[0] + contextRadius);
    for (let c = 1; c < changedIdx.length; c++) {
      const s = Math.max(0, changedIdx[c] - contextRadius);
      const e = Math.min(ops.length - 1, changedIdx[c] + contextRadius);
      if (s <= gEnd + 1) {
        gEnd = Math.max(gEnd, e);
      } else {
        groups.push([gStart, gEnd]);
        gStart = s;
        gEnd = e;
      }
    }
    groups.push([gStart, gEnd]);

    const hunks = [`diff --git a/${p} b/${p}`, `--- a/${p}`, `+++ b/${p}`];
    for (const [s, e] of groups) {
      let oldStart = null;
      let newStart = null;
      let oldCount = 0;
      let newCount = 0;
      const body = [];
      for (let k = s; k <= e; k++) {
        const o = ops[k];
        if (o.op === 'eq') {
          if (oldStart === null) oldStart = o.oldNo;
          if (newStart === null) newStart = o.newNo;
          oldCount++;
          newCount++;
          body.push(` ${o.line}`);
        } else if (o.op === 'del') {
          if (oldStart === null) oldStart = o.oldNo;
          oldCount++;
          body.push(`-${o.line}`);
        } else if (o.op === 'add') {
          if (newStart === null) newStart = o.newNo;
          newCount++;
          body.push(`+${o.line}`);
        }
      }
      hunks.push(`@@ -${oldStart ?? 1},${oldCount} +${newStart ?? 1},${newCount} @@`);
      hunks.push(...body);
    }
    fileBlocks.push(hunks.join('\n'));
  }

  return fileBlocks.length > 0 ? fileBlocks.join('\n\n') : '(no diff)';
}

export function runNamedCheckSuite(filesMap, suitePath = 'test/suite.test.mjs') {
  const runner = `
    const checks = __entry.CHECKS || __entry.default || [];
    const passed = [];
    const failed = [];
    for (const chk of checks) {
      try {
        chk.run();
        passed.push({ id: chk.id, title: chk.title });
      } catch (err) {
        failed.push({
          id: chk.id,
          title: chk.title,
          error: String(err && err.message ? err.message : err).slice(0, 220),
        });
      }
    }
    return { total: checks.length, passed, failed };
  `;
  return runWorkspaceEntry(filesMap, suitePath, runner, 1500);
}

export function formatTestRunWithGreenTracker({
  arm,
  headFilesMap,
  greenFilesMap,
  currentFilesMap,
  greenTreeSha,
  greenPassedIds,
  regressedCycles,
  suiteResult,
}) {
  if (suiteResult.failed.length === 0) {
    return `PASS: all ${suiteResult.total}/${suiteResult.total} workspace checks passed (${suiteResult.passed.map((p) => p.id).join(', ')}).`;
  }

  const failLines = suiteResult.failed.map((f) => `  - [${f.id}] ${f.title}: ${f.error}`);
  const baseFailMsg = `FAIL: ${suiteResult.passed.length}/${suiteResult.total} passed, ${suiteResult.failed.length} failed:\n${failLines.join('\n')}`;

  if (arm === 'stock-delayed-diffstat-tracker') {
    // Exact `src/hygiene-checkpoint.mjs` `createGreenCheckpointTracker({ minRegressedCycles: 2 })`
    if (regressedCycles < 2) {
      return baseFailMsg;
    }
    const stat = computeDiffStat(greenFilesMap, currentFilesMap);
    return `${baseFailMsg}\n\n[Modulator green-checkpoint tracker] Tests passed at turn 2 (tree ${greenTreeSha}) and have failed for ${regressedCycles} cycles. Working-tree diff --stat since last green:\n${stat}`;
  }

  if (arm === 'immediate-diffstat-prose-warning') {
    const stat = computeDiffStat(greenFilesMap, currentFilesMap);
    return `${baseFailMsg}\n\n[Modulator green-checkpoint tracker] Tests passed at the previous green checkpoint (turn 2, tree ${greenTreeSha}) and regressed after your latest edits (cycle ${regressedCycles}). Preserve your earlier working Part-1 changes and fix what broke since the checkpoint.\nWorking-tree diff --stat since green checkpoint (${greenTreeSha}):\n${stat}`;
  }

  if (arm === 'zeller-green-transition-hunk-delta') {
    const greenSet = new Set(greenPassedIds);
    const flipped = suiteResult.failed.filter((f) => greenSet.has(f.id));
    const neverGreen = suiteResult.failed.filter((f) => !greenSet.has(f.id));

    const protectedFiles = [];
    for (const p of [...headFilesMap.keys()].sort()) {
      if ((headFilesMap.get(p) ?? '') !== (greenFilesMap.get(p) ?? '')) {
        protectedFiles.push(p);
      }
    }

    const transitionDelta = computeUnifiedHunkDelta(greenFilesMap, currentFilesMap, 3);
    const flippedLine = flipped.length
      ? flipped.map((f) => `${f.id} (${f.title})`).join(', ')
      : '(none — all green-checkpoint checks pass!)';
    const openLine = neverGreen.length
      ? neverGreen.map((f) => `${f.id} (${f.title})`).join(', ')
      : '(none)';

    return `${baseFailMsg}

[Modulator Zeller green-checkpoint delta (tree ${greenTreeSha}, turn 2)]
1. PROTECTED GREEN BASELINE (HEAD..${greenTreeSha} — ${greenPassedIds.length}/${greenPassedIds.length} Part-1 & baseline checks passed across ${protectedFiles.join(', ')}; do NOT revert validated Part-1 invariants).
2. REGRESSED SINCE ${greenTreeSha} (PASS -> FAIL): ${flippedLine}
3. NEW PART-2 CHECKS STILL OPEN: ${openLine}
4. EXACT TRANSITION HUNKS (git diff -U3 ${greenTreeSha}..WORKTREE — "-" lines were green at ${greenTreeSha}, "+" lines are current worktree):
\`\`\`diff
${transitionDelta}
\`\`\``;
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export const ZELLER_ACTION_SPEC = `You are working in a 12-file JavaScript (ESM \`.mjs\`) repository.
Emit 1 to 5 \`<action>\` blocks per turn using ONLY these exact formats (never use JSON escaping):

1. List workspace files:
<action name="list_files" />

2. Read a file slice (up to 90 lines per read):
<action name="read_file" path="src/example.mjs" start="1" end="90" />

3. Search across files:
<action name="grep_files" query="symbolName" />

4. Inspect \`git diff HEAD\` across the working tree:
<action name="git_diff_head" />

5. Edit an existing file (exact character/whitespace match between \`<<<TARGET\` and \`===\`):
<action name="edit_file" path="src/example.mjs">
<<<TARGET
exact existing lines
===
replacement lines
>>>
</action>

6. Run the repository's check suite (\`test/suite.test.mjs\`):
<action name="run_tests" />

7. Complete the task once all Part-1 and Part-2 checks pass:
<action name="finish" />`;

export function stepZellerActions({
  arm,
  headFilesMap,
  greenFilesMap,
  currentFilesMap,
  greenTreeSha,
  greenPassedIds,
  regressedCycles,
  actionCalls,
}) {
  let finished = false;
  let nextRegressedCycles = regressedCycles;
  let readCalls = 0;
  let gitDiffCalls = 0;
  let editFailures = 0;
  let editSuccesses = 0;
  const observations = [];

  for (const tc of actionCalls.slice(0, 5)) {
    if (tc.name === 'list_files') {
      const listing = [...currentFilesMap.keys()]
        .sort()
        .map((p) => `${p} (${currentFilesMap.get(p).split('\n').length} lines)`)
        .join('\n');
      observations.push(`<observation name="list_files">\n${listing}\n</observation>`);
    } else if (tc.name === 'read_file') {
      readCalls++;
      const p = normalizePosix(tc.attrs.path || '');
      if (!currentFilesMap.has(p)) {
        observations.push(`<observation name="read_file" path="${p}" error="true">ENOENT: no such file '${p}'</observation>`);
      } else {
        const allLines = currentFilesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.attrs.start || '1', 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 89, Number.parseInt(tc.attrs.end || String(s + 89), 10) || (s + 89)));
        const slice = allLines.slice(s - 1, e).join('\n');
        observations.push(`<observation name="read_file" path="${p}" lines="${s}-${e}" total_lines="${allLines.length}">\n${slice}\n</observation>`);
      }
    } else if (tc.name === 'grep_files') {
      const q = String(tc.attrs.query || '').trim();
      const hits = [];
      if (q) {
        for (const [p, content] of [...currentFilesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let idx = 0; idx < lines.length; idx++) {
            if (lines[idx].includes(q)) {
              hits.push(`${p}:${idx + 1}: ${lines[idx]}`);
              if (hits.length >= 20) break;
            }
          }
          if (hits.length >= 20) break;
        }
      }
      observations.push(`<observation name="grep_files" query="${q}">\n${hits.length ? hits.join('\n') : '(0 matches)'}\n</observation>`);
    } else if (tc.name === 'git_diff_head') {
      gitDiffCalls++;
      const fullDiff = computeUnifiedHunkDelta(headFilesMap, currentFilesMap, 2);
      observations.push(`<observation name="git_diff_head">\n${fullDiff}\n</observation>`);
    } else if (tc.name === 'edit_file') {
      const p = normalizePosix(tc.attrs.path || '');
      const m = tc.body.match(/<<<TARGET\r?\n([\s\S]*?)\r?\n===\r?\n([\s\S]*?)\r?\n>>>/);
      if (!m) {
        editFailures++;
        observations.push(
          `<observation name="edit_file" path="${p}" error="true">Malformed edit_file body: wrap exact old and new lines in <<<TARGET ... === ... >>>.</observation>`,
        );
      } else if (!currentFilesMap.has(p)) {
        editFailures++;
        observations.push(`<observation name="edit_file" path="${p}" error="true">Error: ENOENT: no such file '${p}'</observation>`);
      } else {
        const cur = currentFilesMap.get(p);
        const firstIdx = cur.indexOf(m[1]);
        if (firstIdx < 0) {
          editFailures++;
          observations.push(`<observation name="edit_file" path="${p}" error="true">Error: Target string not found in '${p}'.</observation>`);
        } else if (cur.indexOf(m[1], firstIdx + 1) >= 0) {
          editFailures++;
          observations.push(
            `<observation name="edit_file" path="${p}" error="true">Error: Target string matched multiple locations in '${p}'. Include more surrounding context lines.</observation>`,
          );
        } else {
          currentFilesMap.set(p, cur.slice(0, firstIdx) + m[2] + cur.slice(firstIdx + m[1].length));
          editSuccesses++;
          observations.push(`<observation name="edit_file" path="${p}">Edited '${p}' successfully.</observation>`);
        }
      }
    } else if (tc.name === 'write_file') {
      const p = normalizePosix(tc.attrs.path || '');
      if (!p) {
        observations.push(`<observation name="write_file" error="true">Missing path attribute.</observation>`);
      } else {
        const fence = tc.body.match(/```(?:js|javascript|mjs)?\s*\r?\n([\s\S]*?)```/i);
        const content = fence ? fence[1] : tc.body.replace(/^\r?\n|\r?\n$/g, '');
        currentFilesMap.set(p, content);
        editSuccesses++;
        observations.push(`<observation name="write_file" path="${p}">Wrote '${p}' (${content.split('\n').length} lines).</observation>`);
      }
    } else if (tc.name === 'run_tests') {
      try {
        const suiteResult = runNamedCheckSuite(currentFilesMap);
        if (suiteResult.failed.length > 0) {
          nextRegressedCycles += 1;
          const formatted = formatTestRunWithGreenTracker({
            arm,
            headFilesMap,
            greenFilesMap,
            currentFilesMap,
            greenTreeSha,
            greenPassedIds,
            regressedCycles: nextRegressedCycles,
            suiteResult,
          });
          observations.push(`<observation name="run_tests" error="true">\n${formatted}\n</observation>`);
        } else {
          nextRegressedCycles = 0;
          const formatted = formatTestRunWithGreenTracker({
            arm,
            headFilesMap,
            greenFilesMap,
            currentFilesMap,
            greenTreeSha,
            greenPassedIds,
            regressedCycles: 0,
            suiteResult,
          });
          observations.push(`<observation name="run_tests">\n${formatted}\n</observation>`);
        }
      } catch (err) {
        nextRegressedCycles += 1;
        observations.push(`<observation name="run_tests" error="true">Syntax/Runtime Error: ${String(err?.stack || err?.message || err).slice(0, 900)}</observation>`);
      }
    } else if (tc.name === 'finish') {
      finished = true;
      observations.push(`<observation name="finish">Task finished.</observation>`);
      break;
    } else {
      observations.push(`<observation name="${tc.name}" error="true">Unknown action '${tc.name}'.</observation>`);
    }
  }

  return {
    observations,
    finished,
    regressedCycles: nextRegressedCycles,
    readCalls,
    gitDiffCalls,
    editFailures,
    editSuccesses,
  };
}
