// Independent $0-LLM Format Parser for Newly Generated Expected / Golden / Snapshot Outputs
// (`expected-output-format-validity`).
//
// Validates newly added or modified unambiguous structured payloads inside expected, golden,
// regression-output, and snapshot files (`.out`, `.result`, `.golden`, `.expected`, `.snap`,
// and `expected/**/*.json` / `golden/**/*.json`) using a real parser (`JSON.parse`), catching
// self-confirming malformed golden captures (such as a stray `)` in `]})` copied across
// expected outputs) while ignoring deliberately invalid/error fixtures, untouched baseline
// lines, and free-form text.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { readAuditSource } from './audit-source.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const DELIBERATELY_INVALID_PATH_RE =
  /(?:^|[/_.-])(?:invalid|malformed|corrupt(?:ed)?|broken|bad|syntax[-_]?err\w*|parse[-_]?err\w*|unterminated|truncated)(?:[/_.-]|$)/i;

const DELIBERATELY_INVALID_CONTEXT_RE =
  /\b(?:invalid|malformed|corrupt(?:ed)?|broken|syntax\s*error|parse\s*error|unterminated|bad[_\s-]?json|rejects?\s+malformed|fails?\s+to\s+parse)\b/i;

const EXPECTED_JSON_FILE_RE =
  /(?:^|\/)(?:expected|golden|__snapshots__|snapshots)\/(?:[^/]+\/)*[^/]+\.json$|(?:^|\/)(?:[^/]*[._-](?:expected|golden)|(?:expected|golden)[._-][^/]*)\.json$/i;

const TABULAR_EXPECTED_FILE_RE = /\.(?:out|result|golden|expected)$/i;
const SNAPSHOT_FILE_RE = /\.snap$/i;

const SQL_DECLARES_JSON_RE =
  /\bFORMAT\s+JSON\b|\b(?:jsonb?_build_object|jsonb?_build_array|row_to_json|to_jsonb?|jsonb?_agg|jsonb?_object|json_ serialize|json_object|json_array)\s*\(|::\s*jsonb?\b/i;

const TABULAR_RULER_RE = /^\s*-{4,}(?:\+-{4,})*\s*$/;
const TABULAR_ROW_COUNT_RE = /^\((\d+)\s+rows?\)\s*$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isCandidateExpectedOutputFile(relPath) {
  const rel = toPosix(relPath);
  if (!rel || DELIBERATELY_INVALID_PATH_RE.test(rel)) return false;
  return (
    EXPECTED_JSON_FILE_RE.test(rel) ||
    TABULAR_EXPECTED_FILE_RE.test(rel) ||
    SNAPSHOT_FILE_RE.test(rel)
  );
}

/**
 * Parse unified diff hunks into per-file added line intervals `Map<path, Array<[start, end]>>`
 * (1-indexed inclusive in the post-image file) plus reconstructed post-image added text for
 * pure patch-only offline replay.
 */
function parseUnifiedDiffAddedRanges(diffText) {
  const byFile = new Map();
  let cur = null;
  let newLine = 0;
  for (const rawLine of String(diffText ?? '').split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      cur = null;
      continue;
    }
    if (rawLine.startsWith('+++ b/')) {
      const rel = toPosix(rawLine.slice(6).trim());
      if (rel && rel !== '/dev/null') {
        if (!byFile.has(rel)) byFile.set(rel, { ranges: [], addedLinesWithNums: [] });
        cur = byFile.get(rel);
      } else {
        cur = null;
      }
      continue;
    }
    if (!cur) continue;
    const hunk = /^@@\s*-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s*@@/.exec(rawLine);
    if (hunk) {
      newLine = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      // A pure deletion changes the gap between surviving lines. Only recheck
      // blocks spanning that gap, so adjacent baseline blocks stay untouched.
      cur.ranges.push(count > 0 ? [newLine, newLine + count - 1] : [newLine + 0.5, newLine + 0.5]);
      continue;
    }
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      cur.addedLinesWithNums.push({ line: newLine, text: rawLine.slice(1) });
      newLine += 1;
    } else if (rawLine.startsWith(' ')) {
      cur.addedLinesWithNums.push({ line: newLine, text: rawLine.slice(1) });
      newLine += 1;
    }
  }
  return byFile;
}

function rangesOverlap(ranges, startLine, endLine) {
  if (!ranges) return true; // untracked or full-file check
  for (const [a, b] of ranges) {
    if (startLine <= b && endLine >= a) return true;
  }
  return false;
}

function describeJsonSyntaxFailure(jsonText, err, baseLine = 1) {
  const msg = String(err?.message ?? 'Invalid JSON');
  const posMatch = /\bposition\s+(\d+)\b/i.exec(msg);
  let lineOffset = 0;
  let snippet = '';
  if (posMatch) {
    const pos = Math.max(0, Math.min(jsonText.length, Number(posMatch[1])));
    for (let i = 0; i < pos; i += 1) {
      if (jsonText[i] === '\n') lineOffset += 1;
    }
    const start = Math.max(0, pos - 24);
    const end = Math.min(jsonText.length, pos + 24);
    snippet = jsonText.slice(start, end).replace(/\s+/g, ' ').trim();
  } else {
    snippet = jsonText.slice(0, 48).replace(/\s+/g, ' ').trim();
  }
  return {
    line: baseLine + lineOffset,
    error: msg,
    snippet,
  };
}

/**
 * Unwrap a `psql`-style tabular result body into 1 or more multi-line cell values.
 * Handles right-padded `+` line-continuation markers (`[ \t]*\+$`) and single-space left margin.
 */
function unwrapTabularSingleColumnRows(bodyLines, expectedRows = 1) {
  const rows = [];
  let current = [];
  let currentStartIdx = 0;

  for (let i = 0; i < bodyLines.length; i += 1) {
    const raw = bodyLines[i];
    if (current.length === 0) currentStartIdx = i;
    const hasContinuation = /\+$/.test(raw);
    const unindented = raw.startsWith(' ') ? raw.slice(1) : raw;
    if (hasContinuation) {
      current.push(unindented.replace(/[ \t]*\+$/, ''));
    } else {
      current.push(unindented.trimEnd());
      rows.push({ text: current.join('\n').trim(), startOffset: currentStartIdx });
      current = [];
    }
  }
  if (current.length > 0) {
    rows.push({ text: current.join('\n').trim(), startOffset: currentStartIdx });
  }
  if (expectedRows === 1 && rows.length > 1) {
    return [{ text: rows.map((r) => r.text).join('\n').trim(), startOffset: 0 }];
  }
  return rows;
}

function validateTabularExpectedFile(relPath, fullText, addedRanges = null) {
  const lines = String(fullText ?? '').split(/\r?\n/);
  const failures = [];
  let validCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (!TABULAR_RULER_RE.test(lines[i])) continue;
    // Skip multi-column tables (`----+----`); only single-column JSON payload blocks are unambiguous here.
    if (lines[i].includes('+')) continue;

    // Inspect preceding lines belonging to THIS query/header (stop at any previous block boundary).
    let lookbackStart = i;
    for (let k = i - 1; k >= Math.max(0, i - 10); k -= 1) {
      if (
        TABULAR_ROW_COUNT_RE.test(lines[k]) ||
        /^\s*(?:ERROR|FATAL|PANIC):/.test(lines[k]) ||
        TABULAR_RULER_RE.test(lines[k])
      ) {
        break;
      }
      lookbackStart = k;
    }
    const contextAbove = lines.slice(lookbackStart, i).join('\n');
    if (DELIBERATELY_INVALID_CONTEXT_RE.test(contextAbove)) continue;
    const declaresJson = SQL_DECLARES_JSON_RE.test(contextAbove);
    if (!declaresJson) continue;

    // Find `(N row[s])` or `ERROR:` terminator
    let endIdx = -1;
    let rowCount = 0;
    let abortedByError = false;
    for (let j = i + 1; j < lines.length && j <= i + 4000; j += 1) {
      if (/^\s*(?:ERROR|FATAL|PANIC):/.test(lines[j])) {
        abortedByError = true;
        break;
      }
      const rm = TABULAR_ROW_COUNT_RE.exec(lines[j]);
      if (rm) {
        endIdx = j;
        rowCount = Number(rm[1]);
        break;
      }
    }
    if (abortedByError || endIdx === -1 || rowCount === 0) continue;

    const blockStartLine = i + 2; // 1-indexed first data line
    const blockEndLine = endIdx; // 1-indexed
    if (!rangesOverlap(addedRanges, lookbackStart + 1, blockEndLine + 1)) continue;

    const bodyLines = lines.slice(i + 1, endIdx);
    const unwrappedRows = unwrapTabularSingleColumnRows(bodyLines, rowCount);

    for (const row of unwrappedRows) {
      if (!row.text) continue;
      // Skip explicit SQL NULL / empty cells or truncated ellipsis display
      if (!row.text.startsWith('{') && !row.text.startsWith('[')) continue;
      if (/\.\.\.\s*$/.test(row.text)) continue;
      try {
        JSON.parse(row.text);
        validCount += 1;
      } catch (err) {
        const detail = describeJsonSyntaxFailure(row.text, err, blockStartLine + row.startOffset);
        failures.push({
          path: relPath,
          format: 'JSON',
          line: detail.line,
          error: detail.error,
          snippet: detail.snippet,
        });
      }
    }
    i = endIdx;
  }

  return { failures, validCount };
}

function validateStandaloneJsonExpectedFile(relPath, fullText, addedRanges = null) {
  // Any change, including a deletion at EOF, affects the single JSON document.
  if (addedRanges?.length === 0) return { failures: [], validCount: 0 };
  const trimmed = String(fullText ?? '').trim();
  if (!trimmed) return { failures: [], validCount: 0 };
  try {
    JSON.parse(trimmed);
    return { failures: [], validCount: 1 };
  } catch (err) {
    const detail = describeJsonSyntaxFailure(trimmed, err, 1);
    return {
      failures: [
        {
          path: relPath,
          format: 'JSON',
          line: detail.line,
          error: detail.error,
          snippet: detail.snippet,
        },
      ],
      validCount: 0,
    };
  }
}

function validateSnapshotExpectedFile(relPath, fullText, addedRanges = null) {
  const text = String(fullText ?? '');
  const failures = [];
  let validCount = 0;
  const snapRe = /exports\[`([^`]+)`\]\s*=\s*`([\s\S]*?)`;/g;

  for (const m of text.matchAll(snapRe)) {
    const key = m[1];
    const rawBody = m[2];
    if (!/\bjson\b/i.test(key) || DELIBERATELY_INVALID_CONTEXT_RE.test(key)) continue;

    let startLine = 1;
    for (let i = 0; i < m.index; i += 1) {
      if (text[i] === '\n') startLine += 1;
    }
    const spanLines = m[0].split('\n').length;
    if (!rangesOverlap(addedRanges, startLine, startLine + spanLines - 1)) continue;

    const unescaped = rawBody
      .replace(/\\`/g, '`')
      .replace(/\\\$\{/g, '${')
      .replace(/\\\\/g, '\\')
      .trim();
    const unquoted =
      unescaped.startsWith('"') && unescaped.endsWith('"')
        ? (() => {
            try {
              const inner = JSON.parse(unescaped);
              return typeof inner === 'string' ? inner.trim() : unescaped;
            } catch {
              return unescaped;
            }
          })()
        : unescaped;

    if (!unquoted.startsWith('{') && !unquoted.startsWith('[')) continue;
    try {
      JSON.parse(unquoted);
      validCount += 1;
    } catch (err) {
      const detail = describeJsonSyntaxFailure(unquoted, err, startLine);
      failures.push({
        path: relPath,
        format: 'JSON',
        line: detail.line,
        error: detail.error,
        snippet: detail.snippet,
      });
    }
  }
  return { failures, validCount };
}

function validateExpectedFileContent(relPath, text, addedRanges = null) {
  const rel = toPosix(relPath);
  if (!isCandidateExpectedOutputFile(rel)) return { failures: [], validCount: 0 };
  if (EXPECTED_JSON_FILE_RE.test(rel)) {
    return validateStandaloneJsonExpectedFile(rel, text, addedRanges);
  }
  if (SNAPSHOT_FILE_RE.test(rel)) {
    return validateSnapshotExpectedFile(rel, text, addedRanges);
  }
  if (TABULAR_EXPECTED_FILE_RE.test(rel)) {
    return validateTabularExpectedFile(rel, text, addedRanges);
  }
  return { failures: [], validCount: 0 };
}

/**
 * Analyze newly added or modified expected/golden/snapshot files in `cwd` (or from `patchText`)
 * with an independent format parser when the declared format is unambiguous.
 */
export function analyzeExpectedOutputFormat({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
} = {}) {
  const allFailures = [];
  let validPayloadsChecked = 0;
  const checkedFiles = [];

  if (patchText && !cwd) {
    const byFile = parseUnifiedDiffAddedRanges(patchText);
    for (const [rel, info] of byFile.entries()) {
      if (!isCandidateExpectedOutputFile(rel) || info.addedLinesWithNums.length === 0) continue;
      checkedFiles.push(rel);
      const maxLine = info.addedLinesWithNums.at(-1)?.line ?? info.addedLinesWithNums.length;
      const sparse = Array.from({ length: maxLine }, () => '');
      for (const item of info.addedLinesWithNums) {
        if (item.line >= 1) sparse[item.line - 1] = item.text;
      }
      const res = validateExpectedFileContent(rel, sparse.join('\n'), info.ranges);
      allFailures.push(...res.failures);
      validPayloadsChecked += res.validCount;
    }
  } else if (cwd) {
    try {
      const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
      const untracked = new Set();
      const candidates = new Set();
      for (const line of statusOut.split(/\r?\n/)) {
        if (line.length < 4) continue;
        const code = line.slice(0, 2);
        let raw = line.slice(3).trim();
        const arrow = raw.indexOf(' -> ');
        if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
        const rel = toPosix(raw.replace(/^"|"$/g, ''));
        if (!rel) continue;
        if (isCandidateExpectedOutputFile(rel)) {
          candidates.add(rel);
          if (code === '??') untracked.add(rel);
        }
      }

      const diffNamesOut = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--name-only', baseRef || 'HEAD', '--'],
        {
          cwd,
          encoding: 'utf8',
          timeout: 1500,
          maxBuffer: 4 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        },
      );
      for (const line of diffNamesOut.split(/\r?\n/)) {
        const rel = toPosix(line.trim());
        if (rel && isCandidateExpectedOutputFile(rel)) candidates.add(rel);
      }

      const trackedCandidates = [...candidates].filter((rel) => !untracked.has(rel));
      let diffRangesByFile = new Map();
      if (trackedCandidates.length > 0) {
        const diffOut = execFileSync(
          'git',
          ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--', ...trackedCandidates.slice(0, 40)],
          {
            cwd,
            encoding: 'utf8',
            timeout: 1500,
            maxBuffer: 8 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
          },
        );
        diffRangesByFile = parseUnifiedDiffAddedRanges(diffOut);
      }

      for (const rel of [...candidates].sort()) {
        if (!resolveInsideCheckout(cwd, rel).ok) continue;
        const text = readAuditSource(cwd, rel, 1024 * 1024);
        if (!text) continue;
        const ranges = untracked.has(rel) ? null : (diffRangesByFile.get(rel)?.ranges ?? []);
        if (!untracked.has(rel) && ranges.length === 0) continue;
        checkedFiles.push(rel);
        const res = validateExpectedFileContent(rel, text, ranges);
        allFailures.push(...res.failures);
        validPayloadsChecked += res.validCount;
      }
    } catch {
      // non-git or bounded timeout fallback
    }
  }

  const samples = allFailures.slice(0, 4);
  const bullets = samples.map(
    (f) =>
      `- [expected-output-format-validity] \`${f.path}:${f.line}\` contains malformed ${f.format} (${f.error}${f.snippet ? ` near \`${f.snippet}\`` : ''}).`,
  );

  return {
    triggered: allFailures.length > 0,
    failureCount: allFailures.length,
    validPayloadsChecked,
    checkedFiles,
    failures: allFailures,
    bullets,
  };
}

export function formatExpectedOutputFormatHold(snapshot) {
  if (!snapshot?.triggered || snapshot.failureCount === 0) return null;
  const more =
    snapshot.failureCount > snapshot.bullets.length
      ? ` (+${snapshot.failureCount - snapshot.bullets.length} more malformed payload(s) in ${posix.basename(snapshot.failures[0].path)})`
      : '';
  return [
    `[expected-output-format-validity] Independent parser rejected ${snapshot.failureCount} newly generated expected/golden structured payload(s)${more}:`,
    ...snapshot.bullets,
    'Self-captured expected outputs can pass diff comparisons even when the emitted document is syntactically invalid. Fix the producer/emitter code generating this output, re-run the test suite to regenerate valid expected output, and verify a real parser accepts the complete document before finishing.',
  ].join('\n');
}

export function formatExpectedOutputFormatAuditBlock(snapshot) {
  if (!snapshot?.triggered || snapshot.failureCount === 0) return '';
  return [
    `[expected-output-format-validity] Independent parser rejected ${snapshot.failureCount} newly generated expected/golden structured payload(s):`,
    ...snapshot.bullets,
    'Verify the producer/emitter generates syntactically valid documents under a strict parser rather than matching self-captured malformed golden files.',
  ].join('\n');
}

export function createExpectedOutputFormatTracker() {
  let firstGreenNoteDelivered = false;
  let finishHoldDelivered = false;
  let handEditHoldDelivered = false;
  const previouslyMalformedPaths = new Set();

  return {
    reset() {
      firstGreenNoteDelivered = false;
      finishHoldDelivered = false;
      handEditHoldDelivered = false;
      previouslyMalformedPaths.clear();
    },
    peekFirstGreenBullets(snapshot) {
      if (snapshot?.triggered) {
        for (const f of snapshot.failures ?? []) {
          if (f?.path) previouslyMalformedPaths.add(f.path);
        }
      }
      if (firstGreenNoteDelivered || !snapshot?.triggered) return [];
      const top = snapshot.failures[0];
      return [
        `- [expected-output-format-validity] \`${top.path}:${top.line}\` failed independent ${top.format} parsing (${snapshot.failureCount} malformed payload(s); ${top.error}${top.snippet ? ` near \`${top.snippet}\`` : ''}). Fix the producer/emitter code and regenerate the expected output rather than hand-editing the golden file alone.`,
      ];
    },
    markFirstGreenNoteDelivered() {
      firstGreenNoteDelivered = true;
    },
    peekFinishHold(snapshot, { hasPassingTestSinceLastEdit = true } = {}) {
      if (snapshot?.triggered) {
        for (const f of snapshot.failures ?? []) {
          if (f?.path) previouslyMalformedPaths.add(f.path);
        }
        if (finishHoldDelivered) return null;
        return {
          kind: 'malformed_expected_output',
          reason: formatExpectedOutputFormatHold(snapshot),
        };
      }
      if (
        previouslyMalformedPaths.size > 0 &&
        !hasPassingTestSinceLastEdit &&
        !handEditHoldDelivered
      ) {
        const paths = [...previouslyMalformedPaths].slice(0, 3).join(', ');
        return {
          kind: 'unverified_expected_hand_edit',
          reason: `[expected-output-format-validity] Expected/golden file(s) (${paths}) now parse cleanly, but no passing test run has verified the producer since the latest edit. Fix the producer/emitter code if needed and re-run your test suite so live output matches the valid expected file before finishing.`,
        };
      }
      return null;
    },
    markFinishHoldDelivered(kind = 'malformed_expected_output') {
      if (kind === 'unverified_expected_hand_edit') handEditHoldDelivered = true;
      else finishHoldDelivered = true;
    },
    getState() {
      return {
        firstGreenNoteDelivered,
        finishHoldDelivered,
        handEditHoldDelivered,
        previouslyMalformedPaths: [...previouslyMalformedPaths],
      };
    },
  };
}
