// $0-LLM (<2ms) Weiser (1981) / Sridharan-Fink-Bodik (2007) Runtime Call-Chain Thin Slicer
// Targets src/adapters/pi/pi-hooks.mjs (onToolResult SHELL_TOOLS isError === true pipeline alongside buildEsmLinkerFactsNote at lines 1577-1595).

const RE_RUNTIME_ERROR_HEADER = /^\s*((?:TypeError|ReferenceError):\s*[^\r\n]+)/m;
const RE_STACK_FRAME = /^\s*at\s+(?:([A-Za-z0-9_$.<>]+)\s+\()?([^()\s]+\.mjs):(\d+):(\d+)\)?/gm;
const RE_FN_HEADER =
  /^\s*(?:export\s+)?(?:async\s+)?function\s+[A-Za-z0-9_$]+\s*\([^)]*\)|^\s*(?:export\s+)?const\s+[A-Za-z0-9_$]+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/;

export function isEligibleSourceFramePath(filePath, workspaceFiles) {
  const clean = String(filePath ?? '').trim().replace(/^\.\//, '');
  if (!clean || clean.startsWith('node:') || clean.includes('node_modules/') || clean.startsWith('<')) {
    return false;
  }
  if (clean.startsWith('tests/') || clean.endsWith('.test.mjs') || clean.endsWith('.unit.mjs')) {
    return false;
  }
  return Object.hasOwn(workspaceFiles, clean);
}

export function extractRuntimeCallchainFrames(rawText, workspaceFiles) {
  const text = String(rawText ?? '');
  const errMatch = RE_RUNTIME_ERROR_HEADER.exec(text);
  if (!errMatch) return null;

  const errorHeader = errMatch[1].trim();
  const errorKind = errorHeader.startsWith('ReferenceError') ? 'ReferenceError' : 'TypeError';

  // Only inspect stack lines starting from the TypeError/ReferenceError header
  const tail = text.slice(errMatch.index);
  const frames = [];
  const seenFileLines = new Set();

  for (const m of tail.matchAll(RE_STACK_FRAME)) {
    const fnName = m[1] || '<anonymous>';
    const path = m[2].trim().replace(/^\.\//, '');
    const line = Number(m[3]);
    const col = Number(m[4]);
    if (!Number.isInteger(line) || line < 1) continue;
    if (!isEligibleSourceFramePath(path, workspaceFiles)) continue;
    const key = `${path}:${line}`;
    if (seenFileLines.has(key)) continue;
    seenFileLines.add(key);
    frames.push({ fnName, path, line, col });
    if (frames.length >= 3) break;
  }

  // Trigger requires >= 2 distinct in-checkout non-test source frames
  const distinctFiles = new Set(frames.map((f) => f.path));
  if (frames.length < 2 || distinctFiles.size < 2) {
    return null;
  }

  const dedupKey = `${frames[0].path}:${frames[0].line}:${errorHeader.slice(0, 80)}`;
  return { errorHeader, errorKind, frames, dedupKey };
}

function extractFrameWindowLines(sourceText, targetLine, maxLinesForFrame = 5) {
  const allLines = String(sourceText ?? '').split(/\r?\n/);
  const clamped = Math.min(Math.max(1, targetLine), allLines.length);

  // Locate enclosing function header upward within 25 lines
  let headerLine = null;
  for (let ln = clamped; ln >= Math.max(1, clamped - 25); ln--) {
    if (RE_FN_HEADER.test(allLines[ln - 1])) {
      headerLine = ln;
      break;
    }
  }

  const picked = [];
  const seen = new Set();
  const pushLine = (ln) => {
    if (ln < 1 || ln > allLines.length || seen.has(ln)) return;
    const trimmed = allLines[ln - 1].trim();
    if (!trimmed || trimmed.startsWith('//')) return;
    seen.add(ln);
    picked.push({ lineNo: ln, text: allLines[ln - 1] });
  };

  if (headerLine !== null) pushLine(headerLine);

  // Add immediate producer/argument lines right above and at targetLine
  const start = Math.max(1, clamped - 3);
  const end = Math.min(allLines.length, clamped + 1);
  for (let ln = start; ln <= end; ln++) {
    if (picked.length >= maxLinesForFrame && ln !== clamped) continue;
    pushLine(ln);
  }
  picked.sort((a, b) => a.lineNo - b.lineNo);
  return picked.slice(0, maxLinesForFrame);
}

export function buildRuntimeCallchainNote({ rawText, isError, workspaceFiles, arm, seenKeys, deliveriesCount }) {
  if (!isError || arm === 'stock-raw-stacktrace') return null;
  if ((deliveriesCount ?? 0) >= 3) return null;

  const hit = extractRuntimeCallchainFrames(rawText, workspaceFiles);
  if (!hit) return null;
  if (seenKeys && seenKeys.has(hit.dedupKey)) return null;

  if (arm === 'matched-trigger-upstream-trace-prose') {
    const chain = hit.frames.map((f) => `${f.path}:${f.line}`).join(' <- ');
    return {
      key: hit.dedupKey,
      framesCount: hit.frames.length,
      text: `[Modulator] Runtime ${hit.errorKind} crossed ${hit.frames.length} repository frames (${chain}). Do not mask the crash with a local null/default guard at Frame 0; read the upstream caller frames in the stack trace to trace where the missing or malformed argument originated.`,
    };
  }

  if (arm === 'weiser-3frame-callchain-handoff-slice') {
    const labels = [
      'Frame 0 — Crash Site',
      'Frame 1 — Direct Caller',
      'Frame 2 — Upstream Caller',
    ];
    const out = [`[Modulator: Runtime Call-Chain Thin Slice — ${hit.errorHeader}]`];
    let totalCodeLines = 0;
    for (let i = 0; i < hit.frames.length; i++) {
      const fr = hit.frames[i];
      const budget = Math.min(5, Math.max(2, 15 - totalCodeLines));
      const rows = extractFrameWindowLines(workspaceFiles[fr.path], fr.line, budget);
      totalCodeLines += rows.length;
      const rangeTag =
        rows.length > 0 ? `L${rows[0].lineNo}-L${rows[rows.length - 1].lineNo}` : `L${fr.line}`;
      out.push(`[${labels[i] ?? `Frame ${i}`}] ${fr.path}:${rangeTag} (at line ${fr.line})`);
      for (const r of rows) {
        const marker = r.lineNo === fr.line ? '>' : ' ';
        out.push(` ${marker} L${r.lineNo}: ${r.text}`);
      }
    }
    return {
      key: hit.dedupKey,
      framesCount: hit.frames.length,
      codeLines: totalCodeLines,
      text: out.join('\n'),
    };
  }

  return null;
}
