// Built-in output transformation: compact_output
// Pure, deterministic, zero I/O. Preserves error/diagnostic lines and exit codes
// while bounding verbose middle sections with head/tail windows and byte/line metadata.

const RE_ERROR_LINE =
  /(?:^|\s)(?:error|err|fatal|fail|failed|panic|exception|traceback|assertionerror|typeerror|referenceerror|syntaxerror|rangeerror)\b|\bTS\d{4,5}\b|\bERR_[A-Z0-9_]+\b|\bENOENT\b|\bEACCES\b|\bECONNREFUSED\b|^\s+at\s+\S+.*:\d+:\d+|exit\s+code\s+[1-9]\d*|^Command timed out after |^\s*(?:not ok|✖|✗|FAIL\s)/i;
const RE_STACK_FRAME = /^\s+at\s+\S+.*:\d+:\d+/;
const RE_INTERNAL_STACK = /^\s+at\s+.*(?:\(node:|node:internal\/|node:async_hooks|node_modules\/)/;
const RE_ASSERTION_VALUE = /^\s*(?:expected|actual|received|left|right|lhs|rhs|got|want)\s*:\s*\S/i;
const RE_PASS_RESET = /^\s*(?:ok\s+\d+\s+-|✔|✓|PASS\s)/;

// Structured compiler/typechecker/linter diagnostics:
//   - TypeScript: `src/a.ts(12,4): error TS2305: ...` or `src/a.ts:12:4 - error TS2305: ...`
//   - Rust/Go/C/ESLint: `src/a.rs:12:4: error[E0308]: ...` or `src/a.go:12:4: error: ...`
const RE_STRUCTURED_DIAG =
  /^([^\s:(][^:(]*?)(?:\((\d+),(\d+)\)|:(\d+)(?::(\d+))?)\s*(?::|\s-\s)\s*error(?:\[([A-Za-z0-9_]+)\]|\s+([A-Z]+\d*|[A-Z_]+))?:\s*(.+)$/i;
const RE_REL_MODULE = /['"`](\.\.?\/[^'"`\s]+)['"`]/g;
const RE_QUOTED_SYM = /['"`]([A-Za-z_$][A-Za-z0-9_$.]*)['"`]/;
const RE_SYNTAX_CODE = /^TS1\d{3}$|^E_SYNTAX$|^SYNTAX/i;

function normalizePosixPath(baseFile, relSpec) {
  const dirParts = String(baseFile).replace(/\\/g, '/').split('/');
  dirParts.pop();
  const relParts = String(relSpec).replace(/\\/g, '/').split('/');
  const out = [...dirParts];
  for (const seg of relParts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else out.push('..');
    } else {
      out.push(seg);
    }
  }
  return out.join('/');
}

function stripExt(path) {
  return path.replace(/\.(?:[cm]?[jt]sx?|rs|go|py|ex|exs)$/i, '');
}

/**
 * Lengauer-Tarjan fault-propagation dominator ranking & multi-file cascade collapse (#507).
 * When a compacted output contains >= 4 structured compiler diagnostics, prioritizes undominated
 * upstream root errors over downstream consumer cascades and collapses >= 3-file identical
 * `(code, symbol)` cascades into 1 representative diagnostic plus a summary line.
 */
function rankCompilerDiagnostics(lines, diagIndices) {
  const parsed = [];
  for (const idx of diagIndices) {
    const line = lines[idx];
    const m = line.match(RE_STRUCTURED_DIAG);
    if (!m) continue;
    // A log timestamp such as "2026-01-01 10:00:12: error: ..." also has two colons.
    if (m[4] && /(?:^|\s|\dT)\d{1,2}$/.test(m[1])) continue;
    const file = m[1].replace(/\\/g, '/');
    const code = (m[6] ?? m[7] ?? 'ERROR').toUpperCase();
    const message = m[8];
    const refs = [];
    for (const rm of message.matchAll(RE_REL_MODULE)) {
      refs.push(normalizePosixPath(file, rm[1]));
    }
    const symMatch = message.match(RE_QUOTED_SYM);
    // Without a symbol, keep the full message and module paths in the grouping key.
    const sym = symMatch?.[1] ?? message.slice(0, 40);
    const cascadeKey = symMatch ? `${code}::${sym}` : JSON.stringify([code, message, refs]);
    parsed.push({ idx, file, code, refs, sym, cascadeKey });
  }
  if (parsed.length < 4) return null;

  const allFiles = new Set();
  const stemToFile = new Map();
  for (const d of parsed) {
    allFiles.add(d.file);
    stemToFile.set(stripExt(d.file), d.file);
  }
  for (const d of parsed) {
    d.resolvedRefs = d.refs.map((r) => (allFiles.has(r) ? r : stemToFile.get(stripExt(r)) ?? r));
    for (const r of d.resolvedRefs) allFiles.add(r);
  }

  const downAdj = new Map([...allFiles].map((f) => [f, new Set()]));
  const upInDeg = new Map([...allFiles].map((f) => [f, 0]));
  for (const d of parsed) {
    for (const target of d.resolvedRefs) {
      if (target !== d.file && !downAdj.get(target).has(d.file)) {
        downAdj.get(target).add(d.file);
        upInDeg.set(d.file, (upInDeg.get(d.file) ?? 0) + 1);
      }
    }
  }

  const domDepth = new Map([...allFiles].map((f) => [f, upInDeg.get(f) === 0 ? 0 : 99]));
  const queue = [...allFiles].filter((f) => upInDeg.get(f) === 0);
  for (let qi = 0; qi < queue.length; qi++) {
    const u = queue[qi];
    const du = domDepth.get(u);
    for (const v of downAdj.get(u) ?? []) {
      if (du + 1 < domDepth.get(v)) {
        domDepth.set(v, du + 1);
        queue.push(v);
      }
    }
  }

  const downReach = new Map();
  for (const f of allFiles) {
    const seen = new Set();
    const stk = [...(downAdj.get(f) ?? [])];
    while (stk.length) {
      const cur = stk.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const nxt of downAdj.get(cur) ?? []) stk.push(nxt);
    }
    downReach.set(f, seen.size);
  }

  const filesByCascade = new Map();
  const diagsByCascade = new Map();
  const diagsPerFile = new Map();
  for (const d of parsed) {
    diagsPerFile.set(d.file, (diagsPerFile.get(d.file) ?? 0) + 1);
    if (!filesByCascade.has(d.cascadeKey)) {
      filesByCascade.set(d.cascadeKey, new Set());
      diagsByCascade.set(d.cascadeKey, []);
    }
    filesByCascade.get(d.cascadeKey).add(d.file);
    diagsByCascade.get(d.cascadeKey).push(d);
  }

  const ranked = [...parsed].sort((a, b) => {
    const sa = RE_SYNTAX_CODE.test(a.code) ? 0 : 1;
    const sb = RE_SYNTAX_CODE.test(b.code) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const ca = filesByCascade.get(a.cascadeKey).size >= 3 ? 1 : 0;
    const cb = filesByCascade.get(b.cascadeKey).size >= 3 ? 1 : 0;
    if (ca !== cb) return ca - cb;
    const da = domDepth.get(a.file) ?? 99;
    const db = domDepth.get(b.file) ?? 99;
    if (da !== db) return da - db;
    const ra = downReach.get(a.file) ?? 0;
    const rb = downReach.get(b.file) ?? 0;
    if (ra !== rb) return rb - ra;
    const fa = diagsPerFile.get(a.file) ?? 0;
    const fb = diagsPerFile.get(b.file) ?? 0;
    if (fa !== fb) return fa - fb;
    return a.idx - b.idx;
  });

  const ordered = [];
  const emittedCascades = new Set();
  const parsedIndices = new Set(parsed.map((d) => d.idx));

  for (const d of ranked) {
    const groupFiles = filesByCascade.get(d.cascadeKey);
    const group = diagsByCascade.get(d.cascadeKey);
    if (groupFiles.size >= 3) {
      if (emittedCascades.has(d.cascadeKey)) continue;
      emittedCascades.add(d.cascadeKey);
      const targetHint = d.resolvedRefs.length ? ` (referencing ${d.resolvedRefs[0]})` : '';
      const note = group.length > 1
        ? `  [cascade-collapsed: +${group.length - 1} downstream ${d.code} diagnostics for '${d.sym}' across ${groupFiles.size} files${targetHint}]`
        : null;
      ordered.push({ idx: d.idx, cascadeNote: note });
    } else {
      ordered.push({ idx: d.idx, cascadeNote: null });
    }
  }

  return { ordered, parsedIndices };
}

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const raw = normalized.split('\n');
  if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();
  return raw;
}

function truncateLineUtf8(line, maxBytes) {
  if (Buffer.byteLength(line) <= maxBytes) return line;
  const budget = maxBytes - Buffer.byteLength('…');
  if (budget <= 0) return '';
  const { read } = new TextEncoder().encodeInto(line, new Uint8Array(budget));
  return line.slice(0, read) + '…';
}

function parseMultiRangeReadSlices(command, totalLines) {
  if (typeof command !== 'string' || !command.trim() || totalLines < 4) return null;
  const rawSteps = command
    .split(/\s*(?:&&|;)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const slices = [];
  let rangeCount = 0;

  for (const step of rawSteps) {
    if (/^cd\s+\S+$/.test(step)) continue;
    // Redirects or mutations disqualify multi-range read mode.
    if (/(?:^|\s)\d*>>?\s*\S|\b(?:sed\s+-[A-Za-z]*i|perl\s+-[A-Za-z]*i|tee|rm|mv|cp|mkdir|touch)\b/.test(step)) {
      return null;
    }
    // Form 1: `sed -n '120,150p' path/to/file` (optionally piped from `nl`)
    const nlSed =
      /^nl(?:\s+-\S+)*\s+['"]?([^\s|'"`]+)['"]?\s*\|\s*sed\s+-n\s+['"]?(\d+)(?:,(\d+))?p['"]?$/.exec(step);
    const plainSed =
      /^sed\s+-n\s+['"]?(\d+)(?:,(\d+))?p['"]?\s+['"]?([^\s|'"`]+)['"]?$/.exec(step);
    if (nlSed) {
      const startLine = Number(nlSed[2]);
      const endLine = Number(nlSed[3] ?? nlSed[2]);
      if (startLine >= 1 && endLine >= startLine) {
        slices.push({
          kind: 'range',
          path: nlSed[1],
          startLine,
          endLine,
          expectedLines: endLine - startLine + 1,
        });
        rangeCount += 1;
        continue;
      }
    }
    if (plainSed) {
      const startLine = Number(plainSed[1]);
      const endLine = Number(plainSed[2] ?? plainSed[1]);
      if (startLine >= 1 && endLine >= startLine) {
        slices.push({
          kind: 'range',
          path: plainSed[3],
          startLine,
          endLine,
          expectedLines: endLine - startLine + 1,
        });
        rangeCount += 1;
        continue;
      }
    }
    // Allow a trailing read-only `grep -n` / `rg -n` / `head` / `tail` step after >= 1 sed range
    if (/^(?:grep|rg|head|tail)\b/.test(step)) {
      slices.push({
        kind: 'aux',
        label: step.slice(0, 72),
        expectedLines: null,
      });
      continue;
    }
    return null;
  }

  if (rangeCount < 2) return null;
  // Map slices sequentially across `[0, totalLines)`. Only allow an `aux` step at the end
  // (earlier uncounted grep output would shift subsequent range boundaries unpredictably).
  if (slices.slice(0, -1).some((s) => s.kind !== 'range')) return null;

  const mapped = [];
  let cursor = 0;
  for (let i = 0; i < slices.length; i += 1) {
    const sl = slices[i];
    if (cursor >= totalLines) break;
    const isLast = i === slices.length - 1;
    const endIdx =
      sl.kind === 'aux' || (isLast && sl.expectedLines === null)
        ? totalLines
        : Math.min(totalLines, cursor + sl.expectedLines);
    if (endIdx > cursor) {
      mapped.push({
        ...sl,
        startIdx: cursor,
        endIdx,
      });
      cursor = endIdx;
    }
  }
  return mapped.filter((m) => m.kind === 'range').length >= 2 ? mapped : null;
}

function lineStructuralPriority(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed) return 0; // blank line: drop first
  if (/^[{}()[\];,]+$/.test(trimmed)) return 1; // closing delimiter only
  if (/^(?:\/\/|#|\/\*|\*)/.test(trimmed)) return 2; // comment
  // High-priority: method/function calls, branch/loop conditions, declarations, returns/errors
  if (
    /\b(?:if|else|for|while|switch|case|match|return|throw|panic|defer|err)\b|[A-Za-z_$][\w$]*(?:\.|->)[A-Za-z_$][\w$]*\s*\(|\b(?:func|fn|def|class)\s+\w+/.test(
      trimmed,
    )
  ) {
    return 5;
  }
  return 3;
}

/**
 * Deterministically compact verbose tool output while preserving error/diagnostic lines and exit status.
 *
 * @param {object} payload
 * @param {string} [payload.text]
 * @param {string} [payload.output]
 * @param {string} [payload.output_excerpt]
 * @param {string} [payload.tool]
 * @param {boolean} [payload.is_error]
 * @param {number | null} [payload.exit_code]
 * @param {{ max_lines?: number, max_bytes?: number, head_lines?: number, tail_lines?: number }} [params]
 */
export function compactOutput(payload = {}, params = {}) {
  const rawText =
    typeof payload?.text === 'string'
      ? payload.text
      : typeof payload?.output === 'string'
        ? payload.output
        : typeof payload?.output_excerpt === 'string'
          ? payload.output_excerpt
          : '';
  const isError = Boolean(payload?.is_error ?? payload?.isError);
  const exitCode = payload?.exit_code ?? payload?.exitCode ?? null;

  const maxLines = Number.isSafeInteger(params?.max_lines) ? params.max_lines : 120;
  const maxBytes = Number.isSafeInteger(params?.max_bytes) ? params.max_bytes : 16384;
  const defaultHead = Math.max(1, Math.min(30, Math.floor(maxLines * 0.35)));
  const defaultTail = Math.max(1, Math.min(50, Math.floor(maxLines * 0.45)));
  const headLines = Number.isSafeInteger(params?.head_lines) ? Math.min(params.head_lines, maxLines) : defaultHead;
  const tailLines = Number.isSafeInteger(params?.tail_lines) ? Math.min(params.tail_lines, maxLines) : defaultTail;

  const lines = splitLines(rawText);
  const originalLines = lines.length;
  const originalBytes = Buffer.byteLength(rawText, 'utf8');

  if (originalLines <= maxLines && originalBytes <= maxBytes) {
    return {
      changed: false,
      target: 'output',
      transform: 'compact_output',
      text: rawText,
      is_error: isError,
      exit_code: exitCode,
      original_bytes: originalBytes,
      original_lines: originalLines,
      output_bytes: originalBytes,
      output_lines: originalLines,
      preserved_error_lines: 0,
      omitted_lines: 0,
      omitted_bytes: 0,
    };
  }

  // One shared budget prevents either window or a byte fallback from
  // displacing diagnostics or adding lines after the other limit was applied.
  const status = exitCode === null ? '' : `; exit_code=${exitCode}`;
  const header = `[compacted: ${originalLines} lines / ${originalBytes} bytes${status}${isError ? '; is_error=true' : ''}]`;
  const marker = Buffer.byteLength(header) <= maxBytes ? header : '';
  const kept = new Map();
  // Track complete source lines by position, even when identical text occurs
  // elsewhere or a diagnostic gets a label in the preview.
  const retainedReadLines = payload?.tool === 'read' ? [] : null;
  const cascadeNotes = new Map();
  let bytesLeft = maxBytes - Buffer.byteLength(marker);
  let linesLeft = maxLines - (marker ? 1 : 0);
  let omittedBytes = originalBytes;
  let preservedErrors = 0;

  function keep(index, diagnostic) {
    if (kept.has(index) || linesLeft <= 0 || bytesLeft <= 0) return false;
    const prefix = diagnostic ? `[L${index + 1}] ` : '';
    const overhead = Buffer.byteLength(prefix) + (marker || kept.size || cascadeNotes.size ? 1 : 0);
    const available = bytesLeft - overhead;
    if (available < 0) return false;
    const line = lines[index];
    const bounded = truncateLineUtf8(line, available);
    if (!bounded && line) return false;
    const bytes = Buffer.byteLength(bounded);
    kept.set(index, prefix + bounded);
    if (bounded === line) retainedReadLines?.push(index + 1);
    linesLeft--;
    bytesLeft -= overhead + bytes;
    // Count source bytes only, excluding labels and the truncation marker.
    omittedBytes -= bounded === line ? bytes : bytes - Buffer.byteLength('…');
    if (index < originalLines - 1 || rawText.endsWith('\n')) omittedBytes--;
    if (diagnostic) preservedErrors++;
    return true;
  }

  function keepCascadeNote(index, note) {
    if (!note || linesLeft <= 0 || bytesLeft <= 0) return;
    const overhead = 1; // leading newline
    const available = bytesLeft - overhead;
    if (available <= 0) return;
    const bounded = truncateLineUtf8(note, available);
    if (!bounded) return;
    cascadeNotes.set(index, bounded);
    linesLeft--;
    bytesLeft -= overhead + Buffer.byteLength(bounded);
  }

  // A single long error can consume the whole preview before the final status.
  if (lines.at(-1)?.startsWith('Command timed out after ')) keep(originalLines - 1, true);
  const diagnostics = [];
  for (let i = 0; i < originalLines; i++) {
    if (RE_ERROR_LINE.test(lines[i])) diagnostics.push(i);
  }
  const rankedCompiler = rankCompilerDiagnostics(lines, diagnostics);
  let summary = -1;
  if (rankedCompiler) {
    // Charge the summary against both limits now and render it last.
    summary = lines.findLastIndex((line, idx) =>
      !rankedCompiler.parsedIndices.has(idx) && /^Found \d+ errors?\b|^error: aborting due to \d+ previous error/i.test(line));
    if (summary >= 0 && Buffer.byteLength(lines[summary]) + 1 <= bytesLeft) keep(summary, false);
    for (const item of rankedCompiler.ordered) {
      if (linesLeft <= 0 || bytesLeft <= 0) break;
      if (keep(item.idx, true)) keepCascadeNote(item.idx, item.cascadeNote);
    }
  }
const RE_SYNDROME_FAIL_START = /^\s*(?:not ok\b|✖\s|✗\s|FAIL\s)/i;
const RE_SYNDROME_PASS_LINE = /^\s*(?:ok\s+\d+\s+-|✔\s|✓\s|PASS\s)/;
const RE_SYNDROME_ERR_CLASS = /^\s*([A-Za-z]*Error(?:\s*\[[^\]]+\])?)\s*:(.*)$/;
const RE_SYNDROME_VAL_LINE = /^\s*(?:expected|actual|received|left|right|lhs|rhs|got|want)\s*:\s*\S/i;

function normalizeSyndromeTemplate(str) {
  return String(str || '')
    .replace(/\b0x[0-9a-f]+\b/gi, '0xHEX')
    .replace(/-?\b\d+(?:\.\d+)?\b/g, 'N')
    .replace(/['"][^'"]{1,24}['"]/g, '"S"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function extractSyndromeLocation(frameLine) {
  const m = /(?:file:\/\/\/[^\s)]*?\/|[( ])((?:src|tests|test|lib|packages|apps)\/[^\s):]+:\d+)(?::\d+)?/.exec(frameLine);
  return m ? m[1] : frameLine.trim().slice(0, 70);
}

function clusterRuntimeFailureSyndromes(lines) {
  const blocks = [];
  let cur = null;
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (RE_SYNDROME_PASS_LINE.test(ln)) {
      if (cur) {
        blocks.push(cur);
        cur = null;
      }
      continue;
    }
    if (RE_SYNDROME_FAIL_START.test(ln)) {
      if (cur) blocks.push(cur);
      cur = {
        headerIdx: i,
        errIdx: -1,
        valIndices: [],
        topAppFrameIdx: -1,
        topTestFrameIdx: -1,
        errClass: 'FAIL',
        errTpl: '',
        appLoc: '',
      };
      continue;
    }
    if (!cur) continue;
    const em = RE_SYNDROME_ERR_CLASS.exec(ln);
    if (em && cur.errIdx === -1) {
      cur.errIdx = i;
      cur.errClass = em[1].trim();
      cur.errTpl = normalizeSyndromeTemplate(em[2]);
      continue;
    }
    if (RE_SYNDROME_VAL_LINE.test(ln) && cur.valIndices.length < 2) {
      cur.valIndices.push(i);
      continue;
    }
    if (RE_STACK_FRAME.test(ln) && !RE_INTERNAL_STACK.test(ln)) {
      if (/(?:\/|\()(?:src|lib|packages|apps)\//.test(ln) && cur.topAppFrameIdx === -1) {
        cur.topAppFrameIdx = i;
        cur.appLoc = extractSyndromeLocation(ln);
      } else if (cur.topTestFrameIdx === -1) {
        cur.topTestFrameIdx = i;
      }
    }
  }
  if (cur) blocks.push(cur);
  if (blocks.length < 3) return null;

  const clusters = new Map();
  for (const b of blocks) {
    const testLoc = b.topTestFrameIdx >= 0 ? extractSyndromeLocation(lines[b.topTestFrameIdx]) : 'unknown';
    const loc = b.appLoc || testLoc;
    const key = `${b.errClass}::${loc}::${b.errTpl}`;
    if (!clusters.has(key)) {
      clusters.set(key, { key, loc, errClass: b.errClass, members: [] });
    }
    clusters.get(key).members.push(b);
  }
  // Only activate syndrome clustering when repeated failures would crowd out distinct syndromes.
  const hasCollapsedCluster = [...clusters.values()].some((c) => c.members.length >= 3);
  return hasCollapsedCluster ? { blocks, clusters } : null;
}

  const parsed = rankedCompiler?.parsedIndices;
  const runtimeSyndromes = !rankedCompiler ? clusterRuntimeFailureSyndromes(lines) : null;
  if (runtimeSyndromes) {
    for (const cluster of runtimeSyndromes.clusters.values()) {
      const rep = cluster.members[0];
      const indices = [
        rep.headerIdx,
        rep.errIdx,
        ...rep.valIndices,
        rep.topAppFrameIdx,
        rep.topTestFrameIdx,
      ].filter((x) => x >= 0);
      let lastKept = -1;
      for (const idx of indices) {
        if (keep(idx, true)) lastKept = idx;
      }
      if (lastKept >= 0 && cluster.members.length >= 3) {
        keepCascadeNote(
          lastKept,
          `  [syndrome-collapsed: +${cluster.members.length - 1} identical ${cluster.errClass} failures at ${cluster.loc}]`,
        );
      }
    }
  } else {
    const primaryDiagnostics = [];
    const appStackFrames = [];
    const internalStackFrames = [];
    let failureContextBudget = 0;
    for (let i = 0; i < originalLines; i++) {
      if (parsed?.has(i)) continue;
      const line = lines[i];
      if (RE_PASS_RESET.test(line)) {
        failureContextBudget = 0;
        continue;
      }
      if (RE_ERROR_LINE.test(line)) {
        if (RE_STACK_FRAME.test(line)) {
          (RE_INTERNAL_STACK.test(line) ? internalStackFrames : appStackFrames).push(i);
        } else {
          primaryDiagnostics.push(i);
          failureContextBudget = 14;
        }
      } else if (failureContextBudget > 0) {
        failureContextBudget--;
        if (line.length <= 200 && RE_ASSERTION_VALUE.test(line)) {
          primaryDiagnostics.push(i);
        }
      }
    }
    for (const tier of [primaryDiagnostics, appStackFrames, internalStackFrames]) {
      for (let lo = 0, hi = tier.length - 1; lo <= hi && linesLeft && bytesLeft > 0; lo++, hi--) {
        keep(tier[lo], true);
        if (hi !== lo) keep(tier[hi], true);
      }
    }
  }
  const rangeHeaders = new Map();
  const multiRanges =
    !isError && !rankedCompiler && !runtimeSyndromes
      ? parseMultiRangeReadSlices(payload?.command, originalLines)
      : null;

  if (multiRanges && linesLeft >= multiRanges.length * 3) {
    // Reserve up to 2 metadata lines per range (header + optional internal omission marker)
    // so every requested file range receives a labeled sample within the fixed budget.
    const metaReserve = Math.min(linesLeft - multiRanges.length, multiRanges.length * 2);
    let pool = Math.max(multiRanges.length, linesLeft - metaReserve);
    const lengths = multiRanges.map((r) => r.endIdx - r.startIdx);
    const quotas = new Array(multiRanges.length).fill(0);
    let remainingSlices = multiRanges.length;
    const settled = new Array(multiRanges.length).fill(false);

    // Water-filling allocation: short ranges keep all lines; leftover quota flows to longer ranges.
    while (remainingSlices > 0 && pool > 0) {
      const share = Math.max(1, Math.floor(pool / remainingSlices));
      let anyCapped = false;
      for (let idx = 0; idx < multiRanges.length; idx += 1) {
        if (settled[idx]) continue;
        if (lengths[idx] <= share) {
          quotas[idx] = lengths[idx];
          pool -= lengths[idx];
          settled[idx] = true;
          remainingSlices -= 1;
          anyCapped = true;
        }
      }
      if (!anyCapped) {
        for (let idx = 0; idx < multiRanges.length; idx += 1) {
          if (settled[idx]) continue;
          const take = Math.min(lengths[idx], Math.max(1, Math.floor(pool / remainingSlices)));
          quotas[idx] = take;
          pool -= take;
          settled[idx] = true;
          remainingSlices -= 1;
        }
        break;
      }
    }

    for (let sIdx = 0; sIdx < multiRanges.length; sIdx += 1) {
      const sl = multiRanges[sIdx];
      const quota = Math.max(1, quotas[sIdx]);
      const hdr =
        sl.kind === 'range'
          ? `[range ${sIdx + 1}/${multiRanges.length}: ${sl.path}:${sl.startLine}-${sl.startLine + (sl.endIdx - sl.startIdx) - 1}]`
          : `[segment ${sIdx + 1}/${multiRanges.length}: ${sl.label}]`;
      if (linesLeft > 1 && bytesLeft > Buffer.byteLength(hdr) + 2) {
        rangeHeaders.set(sl.startIdx, hdr);
        linesLeft -= 1;
        bytesLeft -= Buffer.byteLength(hdr) + 1;
      }

      const indices = [];
      for (let i = sl.startIdx; i < sl.endIdx; i += 1) indices.push(i);
      const chosen =
        indices.length <= quota
          ? indices
          : [...indices]
              .sort((a, b) => {
                // Pin first and last line of each requested range for boundary orientation,
                // then rank calls, branches, and declarations ahead of blank/brace lines.
                const aEdge = a === sl.startIdx || a === sl.endIdx - 1 ? 1 : 0;
                const bEdge = b === sl.startIdx || b === sl.endIdx - 1 ? 1 : 0;
                if (aEdge !== bEdge) return bEdge - aEdge;
                const priDiff = lineStructuralPriority(lines[b]) - lineStructuralPriority(lines[a]);
                if (priDiff !== 0) return priDiff;
                return a - b;
              })
              .slice(0, quota)
              .sort((a, b) => a - b);

      let prevKept = sl.startIdx - 1;
      for (const idx of chosen) {
        if (idx > prevKept + 1 && sl.kind === 'range' && prevKept >= sl.startIdx) {
          const omitStart = sl.startLine + (prevKept + 1 - sl.startIdx);
          const omitEnd = sl.startLine + (idx - 1 - sl.startIdx);
          const omitCount = idx - prevKept - 1;
          keepCascadeNote(
            prevKept,
            `  [... omitted ${sl.path}:${omitStart}-${omitEnd} (${omitCount} line${omitCount === 1 ? '' : 's'}) ...]`,
          );
        }
        if (keep(idx, false)) {
          prevKept = idx;
        }
      }
      if (prevKept >= sl.startIdx && prevKept < sl.endIdx - 1 && sl.kind === 'range') {
        const omitStart = sl.startLine + (prevKept + 1 - sl.startIdx);
        const omitEnd = sl.startLine + (sl.endIdx - 1 - sl.startIdx);
        const omitCount = sl.endIdx - 1 - prevKept;
        keepCascadeNote(
          prevKept,
          `  [... omitted ${sl.path}:${omitStart}-${omitEnd} (${omitCount} line${omitCount === 1 ? '' : 's'}) ...]`,
        );
      }
    }
  } else {
    const window = Math.min(originalLines, Math.max(headLines, tailLines));
    for (let i = 0; i < window && linesLeft && bytesLeft > 0; i++) {
      const tail = originalLines - 1 - i;
      if (i < headLines && !parsed?.has(i)) keep(i, false);
      if (i < tailLines && !parsed?.has(tail)) keep(tail, false);
    }
  }

  const sections = [];
  if (marker) sections.push(marker);
  // Stable sorting keeps ranked diagnostics first and restores source order for context.
  const orderedKeys = [...kept.keys()].sort((a, b) => {
    if (parsed?.has(a)) return parsed.has(b) ? 0 : -1;
    if (parsed?.has(b)) return 1;
    return a - b;
  });
  let nextRangeHdrIdx = 0;
  const sortedRangeStarts = [...rangeHeaders.keys()].sort((a, b) => a - b);
  for (const idx of orderedKeys) {
    if (idx === summary) continue;
    while (
      nextRangeHdrIdx < sortedRangeStarts.length &&
      sortedRangeStarts[nextRangeHdrIdx] <= idx &&
      !parsed?.has(idx)
    ) {
      sections.push(rangeHeaders.get(sortedRangeStarts[nextRangeHdrIdx]));
      nextRangeHdrIdx += 1;
    }
    sections.push(kept.get(idx));
    if (cascadeNotes.has(idx)) sections.push(cascadeNotes.get(idx));
  }
  while (nextRangeHdrIdx < sortedRangeStarts.length) {
    sections.push(rangeHeaders.get(sortedRangeStarts[nextRangeHdrIdx]));
    nextRangeHdrIdx += 1;
  }
  if (kept.has(summary)) sections.push(kept.get(summary));
  const outText = sections.join('\n');
  const outputLines = splitLines(outText).length;
  const outputBytes = Buffer.byteLength(outText, 'utf8');

  return {
    changed: true,
    target: 'output',
    transform: 'compact_output',
    text: outText,
    is_error: isError,
    exit_code: exitCode,
    original_bytes: originalBytes,
    original_lines: originalLines,
    output_bytes: outputBytes,
    output_lines: outputLines,
    preserved_error_lines: preservedErrors,
    ...(retainedReadLines && { retained_read_lines: retainedReadLines }),
    omitted_lines: originalLines - kept.size,
    omitted_bytes: omittedBytes,
  };
}

export const COMPACT_OUTPUT_TRANSFORM = Object.freeze({
  name: 'compact_output',
  description: 'Compacts verbose output with bounded head/tail windows while preserving error lines and exit codes.',
  targets: ['output'],
  params: {
    max_lines: { type: 'integer', min: 10, max: 10000 },
    max_bytes: { type: 'integer', min: 512, max: 1048576 },
    head_lines: { type: 'integer', min: 1, max: 5000 },
    tail_lines: { type: 'integer', min: 1, max: 5000 },
  },
  apply: compactOutput,
});
