// Deterministic $0-LLM Failing-Test Diff-Hunk Ochiai Attribution Transform
// Targets src/transforms/compact-output.mjs & src/detectors/universal-build.mjs (collectTestChecks)
// Pure, zero external dependencies, zero I/O, $0 LLM tokens.

import { compactOutput } from '../../../src/transforms/compact-output.mjs';

export const DEFAULT_MAX_LINES = 32;

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const raw = text.replace(/\r\n/g, '\n').split('\n');
  if (raw.length > 1 && raw.at(-1) === '') raw.pop();
  return raw;
}

/**
 * Compute modified 1-indexed line hunks `{ file, startLine, endLine }` in `workingFiles`
 * relative to `headFiles` (equivalent to `git diff -U0 HEAD` new-file hunk coordinates).
 */
export function computeModifiedHunks(headFiles, workingFiles) {
  const hunks = [];
  for (const file of Object.keys(workingFiles).sort()) {
    const oldSrc = headFiles[file] ?? '';
    const newSrc = workingFiles[file] ?? '';
    if (oldSrc === newSrc) continue;

    const a = splitLines(oldSrc);
    const b = splitLines(newSrc);

    // Classic LCS table (files here are <= 120 lines, O(N*M) takes < 0.05ms)
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    const changedNewLines = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        // Deletion in old at current new cursor j + 1
        changedNewLines.push(Math.min(m, Math.max(1, j + 1)));
        i++;
      } else {
        // Addition/modification at new line j + 1
        changedNewLines.push(j + 1);
        j++;
      }
    }
    while (j < m) {
      changedNewLines.push(j + 1);
      j++;
    }
    if (i < n && changedNewLines.length === 0) {
      changedNewLines.push(Math.max(1, m));
    }

    const sorted = [...new Set(changedNewLines)].sort((x, y) => x - y);
    for (const ln of sorted) {
      const last = hunks.at(-1);
      if (last && last.file === file && ln <= last.endLine + 3) {
        last.endLine = Math.max(last.endLine, ln);
      } else {
        hunks.push({ file, startLine: ln, endLine: ln });
      }
    }
  }
  return hunks;
}

const RE_NOT_OK = /^not ok\s+\d+\s+-\s+(.+)$/;
const RE_FRAME = /\b((?:src|tests)\/[A-Za-z0-9_./-]+):(\d+):(\d+)/;

/**
 * Parse TAP / spec output into structured failing test cases and counts.
 */
export function parseTapOutput(rawText) {
  const lines = splitLines(rawText);
  const failures = [];
  let total = 0;
  let passed = 0;
  let failed = 0;

  let current = null;
  for (const line of lines) {
    const mNotOk = line.match(RE_NOT_OK);
    if (mNotOk) {
      if (current) failures.push(current);
      const fullId = mNotOk[1].trim();
      const suite = fullId.includes('::') ? fullId.split('::')[0].trim() : fullId;
      current = { id: fullId, suite, header: line, errorLine: '', frames: [] };
      continue;
    }
    if (/^(?:ok\s+\d+\s+-|# Subtest:|1\.\.\d+|# tests\s|# pass\s|# fail\s)/.test(line)) {
      if (current) {
        failures.push(current);
        current = null;
      }
      const mTotal = line.match(/^# tests\s+(\d+)/);
      if (mTotal) total = Number(mTotal[1]);
      const mPass = line.match(/^# pass\s+(\d+)/);
      if (mPass) passed = Number(mPass[1]);
      const mFail = line.match(/^# fail\s+(\d+)/);
      if (mFail) failed = Number(mFail[1]);
      continue;
    }
    if (current) {
      if (/^\s*(?:AssertionError|TypeError|ReferenceError|RangeError|SyntaxError|Error):/.test(line)) {
        if (!current.errorLine) current.errorLine = line.trim();
      } else {
        const mf = line.match(RE_FRAME);
        if (mf) {
          current.frames.push({
            raw: line.trim(),
            file: mf[1],
            line: Number(mf[2]),
            col: Number(mf[3]),
          });
        }
      }
    }
  }
  if (current) failures.push(current);
  return { total, passed, failed: failed || failures.length, failures };
}

/**
 * Active control: strips [PASS]/ok banners, [INFO]/[TRACE] logs, and internal frames,
 * keeping failing test blocks in alphabetical suite order up to `maxLines`.
 */
export function failuresOnlyLogStrip(payload, { max_lines = DEFAULT_MAX_LINES } = {}) {
  const parsed = parseTapOutput(payload.text ?? '');
  if (parsed.failures.length === 0) {
    return `TAP summary: ${parsed.passed}/${parsed.total} passed, 0 failed (exit_code=0)`;
  }
  const out = [
    `[failures-only: ${parsed.failures.length} failing of ${parsed.total} tests; exit_code=${payload.exit_code ?? 1}]`,
  ];
  for (const f of parsed.failures) {
    out.push(f.header);
    if (f.errorLine) out.push(`  ${f.errorLine}`);
    for (const fr of f.frames.slice(0, 4)) {
      out.push(`    ${fr.raw}`);
    }
  }
  if (out.length <= max_lines) return out.join('\n');
  const omitted = out.length - (max_lines - 1);
  return [...out.slice(0, max_lines - 1), `[... +${omitted} more failure lines omitted ...]`].join('\n');
}

/**
 * Primary intervention: $0-LLM Ochiai Diff-Hunk Failing-Test Attribution & Regression Partitioning.
 * Uses only standard repo-agnostic signals:
 *   1. `payload.text` (TAP/test stdout with file:line:col stack frames)
 *   2. `modifiedHunks` (`git diff -U0 HEAD` modified line intervals)
 *   3. `previouslyPassingSet` (`collectTestChecks` tests that passed on an earlier revision)
 */
export function ochiaiDiffHunkTestTriage(
  payload,
  { modifiedHunks = [], previouslyPassingSet = new Set(), max_lines = DEFAULT_MAX_LINES } = {},
) {
  const parsed = parseTapOutput(payload.text ?? '');
  if (parsed.failures.length === 0) {
    return `TAP summary: ${parsed.passed}/${parsed.total} passed, 0 failed (exit_code=0)`;
  }

  const regressions = [];
  const openTargets = [];
  for (const f of parsed.failures) {
    if (previouslyPassingSet.has(f.id)) regressions.push(f);
    else openTargets.push(f);
  }

  // Intersect every failing test's stack frames against git diff modified hunks (±1 line slack)
  const hunkKey = (h) => `${h.file}:${h.startLine}-${h.endLine}`;
  const hunkStats = new Map(
    modifiedHunks.map((h) => [
      hunkKey(h),
      { hunk: h, regTests: [], allFailTests: [], ochiai: 0 },
    ]),
  );

  const testMatchedHunks = new Map();
  for (const f of parsed.failures) {
    const isReg = previouslyPassingSet.has(f.id);
    const seenForTest = new Set();
    for (const fr of f.frames) {
      for (const h of modifiedHunks) {
        if (fr.file === h.file && fr.line >= h.startLine - 1 && fr.line <= h.endLine + 1) {
          const k = hunkKey(h);
          if (!seenForTest.has(k)) {
            seenForTest.add(k);
            const st = hunkStats.get(k);
            st.allFailTests.push(f);
            if (isReg) st.regTests.push(f);
          }
        }
      }
    }
    testMatchedHunks.set(f.id, [...seenForTest]);
  }

  const nReg = regressions.length;
  for (const st of hunkStats.values()) {
    if (nReg > 0 && st.regTests.length > 0 && st.allFailTests.length > 0) {
      st.ochiai = st.regTests.length / Math.sqrt(nReg * st.allFailTests.length);
    }
  }

  // Assign each regression to its highest-Ochiai intersecting diff hunk (if any)
  const clusters = new Map();
  const unattributedRegs = [];
  for (const reg of regressions) {
    const candidates = (testMatchedHunks.get(reg.id) ?? [])
      .map((k) => hunkStats.get(k))
      .sort((a, b) => b.ochiai - a.ochiai || b.regTests.length - a.regTests.length);
    if (candidates.length > 0 && candidates[0].ochiai > 0) {
      const topKey = hunkKey(candidates[0].hunk);
      if (!clusters.has(topKey)) clusters.set(topKey, { stat: candidates[0], tests: [] });
      clusters.get(topKey).tests.push(reg);
    } else {
      unattributedRegs.push(reg);
    }
  }

  const sortedClusters = [...clusters.values()].sort(
    (a, b) => b.stat.ochiai - a.stat.ochiai || b.tests.length - a.tests.length,
  );

  const out = [
    `[ochiai-triage: ${parsed.failures.length} failing of ${parsed.total} tests (exit_code=${payload.exit_code ?? 1}) — ${regressions.length} NEW REGRESSION(S), ${openTargets.length} OPEN TARGET(S)]`,
  ];

  for (const cl of sortedClusters) {
    const { hunk, ochiai } = cl.stat;
    const hLabel = `${hunk.file}:${hunk.startLine}-${hunk.endLine}`;
    out.push(
      `[NEW REGRESSION ROOT — Ochiai=${ochiai.toFixed(2)}: ${cl.tests.length}/${regressions.length} newly broken tests traverse git-diff hunk ${hLabel}]`,
    );
    const rep = cl.tests[0];
    out.push(`  ${rep.header}`);
    if (rep.errorLine) out.push(`    ${rep.errorLine}`);
    for (const fr of rep.frames.slice(0, 4)) {
      const hitsHunk =
        fr.file === hunk.file && fr.line >= hunk.startLine - 1 && fr.line <= hunk.endLine + 1;
      out.push(`      ${fr.raw}${hitsHunk ? '  <-- [MODIFIED DIFF HUNK]' : ''}`);
    }
    if (cl.tests.length > 1) {
      const suites = [...new Set(cl.tests.map((t) => t.suite))];
      out.push(
        `  [+${cl.tests.length - 1} duplicate regressed tests across ${suites.length} suite(s) (${suites.join(', ')}) collapsed onto ${hLabel}]`,
      );
    }
  }

  for (const reg of unattributedRegs) {
    out.push(`[NEW REGRESSION — no direct diff-hunk frame] ${reg.header}`);
    if (reg.errorLine) out.push(`  ${reg.errorLine}`);
    for (const fr of reg.frames.slice(0, 3)) out.push(`    ${fr.raw}`);
  }

  if (openTargets.length > 0) {
    out.push(`[OPEN TARGET FAILURES (${openTargets.length} — failed prior to regression)]`);
    for (const ot of openTargets) {
      out.push(`  ${ot.header}`);
      if (ot.errorLine) out.push(`    ${ot.errorLine}`);
      for (const fr of ot.frames.slice(0, 4)) out.push(`      ${fr.raw}`);
    }
  }

  if (out.length <= max_lines) return out.join('\n');
  const omitted = out.length - (max_lines - 1);
  return [...out.slice(0, max_lines - 1), `[... +${omitted} more lines omitted ...]`].join('\n');
}

export function formatTestRunForArm({
  arm,
  rawRun,
  headFiles,
  workingFiles,
  previouslyPassingSet,
  maxLines = DEFAULT_MAX_LINES,
}) {
  const payload = {
    text: rawRun.text,
    is_error: rawRun.exitCode !== 0,
    exit_code: rawRun.exitCode,
  };
  if (arm === 'stock-compact-test-stdout') {
    return compactOutput(payload, { max_lines: maxLines }).text;
  }
  if (arm === 'failures-only-log-strip') {
    return failuresOnlyLogStrip(payload, { max_lines: maxLines });
  }
  if (arm === 'ochiai-diff-hunk-test-triage') {
    const modifiedHunks = computeModifiedHunks(headFiles, workingFiles);
    return ochiaiDiffHunkTestTriage(payload, {
      modifiedHunks,
      previouslyPassingSet,
      max_lines: maxLines,
    });
  }
  throw new Error(`Unknown arm: ${arm}`);
}
