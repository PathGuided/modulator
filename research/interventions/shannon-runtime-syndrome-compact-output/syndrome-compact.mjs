/**
 * Zero-LLM (< 1ms) Claude E. Shannon (1948) Maximum-Entropy Distinct-Syndrome Runtime Output Compactor
 * for `src/transforms/compact-output.mjs` (lines 306-335), invoked by `shell-output-compact` in
 * `packs/universal/pack.json` (lines 197-227: `max_lines: 120, max_bytes: 8192`).
 *
 * Fixes two coupled runtime starvation bugs in `src/transforms/compact-output.mjs` (`lo++, hi--` loop):
 *   1. Middle-of-Log Distinct-Syndrome Starvation: outer-edge parameterized table failures (`01-*` & `09-*`)
 *      exhaust `linesLeft = 119` on duplicate copies of Syndrome A, completely hiding distinct Syndrome B/C
 *      sitting in middle test suites (`03-*` / `04-*`).
 *   2. Tier-2 `appStackFrames` Starvation: because `primaryDiagnostics` runs as Tier 1 ahead of
 *      `appStackFrames` (Tier 2), `>= 30` failing subtests consume 100% of `max_lines = 120` before
 *      even a single `at fn (src/...:line:col)` stack frame is kept.
 */

import { compactOutput } from '../../../src/transforms/compact-output.mjs';

export { compactOutput };

const RE_FAIL_START = /^\s*(?:not ok\b|✖\s|✗\s|FAIL\s)/i;
const RE_PASS_LINE = /^\s*(?:ok\s+\d+\s+-|✔\s|✓\s|PASS\s)/;
const RE_ERR_CLASS = /^\s*([A-Za-z]*Error(?:\s*\[[^\]]+\])?)\s*:(.*)$/;
const RE_VAL_LINE = /^\s*(?:expected|actual|received|left|right|lhs|rhs|got|want)\s*:\s*\S/i;
const RE_STACK = /^\s+at\s+(.+)$/;
const RE_INTERNAL = /(?:\(node:|node:internal\/|node:async_hooks|node_modules\/|__suite_runner__\.mjs)/;

function normalizeSyndromeTemplate(str) {
  return String(str || '')
    .replace(/\b0x[0-9a-f]+\b/gi, '0xHEX')
    .replace(/-?\b\d+(?:\.\d+)?\b/g, 'N')
    .replace(/['"][^'"]{1,24}['"]/g, '"S"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function extractLocationKey(frameLine) {
  const m = /(?:file:\/\/\/[^\s)]*?\/|[( ])((?:src|tests|test|lib)\/[^\s):]+:\d+)(?::\d+)?/.exec(frameLine);
  return m ? m[1] : frameLine.trim().slice(0, 70);
}

export function compactOutputShannonSyndrome(payload = {}, params = {}) {
  const rawText =
    typeof payload?.text === 'string'
      ? payload.text
      : typeof payload?.output === 'string'
        ? payload.output
        : '';
  const isError = Boolean(payload?.is_error ?? payload?.isError);
  const exitCode = payload?.exit_code ?? payload?.exitCode ?? null;
  const maxLines = Number.isSafeInteger(params?.max_lines) ? params.max_lines : 120;
  const maxBytes = Number.isSafeInteger(params?.max_bytes) ? params.max_bytes : 8192;

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const originalLines = lines.length;
  const originalBytes = Buffer.byteLength(rawText, 'utf8');
  if (originalLines <= maxLines && originalBytes <= maxBytes) {
    return compactOutput(payload, params);
  }

  const blocks = [];
  let cur = null;
  for (let i = 0; i < originalLines; i++) {
    const ln = lines[i];
    if (RE_PASS_LINE.test(ln)) {
      if (cur) {
        blocks.push(cur);
        cur = null;
      }
      continue;
    }
    if (RE_FAIL_START.test(ln)) {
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
    const em = RE_ERR_CLASS.exec(ln);
    if (em && cur.errIdx === -1) {
      cur.errIdx = i;
      cur.errClass = em[1].trim();
      cur.errTpl = normalizeSyndromeTemplate(em[2]);
      continue;
    }
    if (RE_VAL_LINE.test(ln) && cur.valIndices.length < 2) {
      cur.valIndices.push(i);
      continue;
    }
    if (RE_STACK.test(ln) && !RE_INTERNAL.test(ln)) {
      if (/\/src\/|\(src\//.test(ln) && cur.topAppFrameIdx === -1) {
        cur.topAppFrameIdx = i;
        cur.appLoc = extractLocationKey(ln);
      } else if (cur.topTestFrameIdx === -1) {
        cur.topTestFrameIdx = i;
      }
    }
  }
  if (cur) blocks.push(cur);
  if (blocks.length < 2) return compactOutput(payload, params);

  const clusters = new Map();
  for (const b of blocks) {
    const testLoc = b.topTestFrameIdx >= 0 ? extractLocationKey(lines[b.topTestFrameIdx]) : 'unknown';
    const loc = b.appLoc || testLoc;
    const key = `${b.errClass}::${loc}::${b.errTpl}`;
    if (!clusters.has(key)) {
      clusters.set(key, { key, loc, errClass: b.errClass, members: [] });
    }
    clusters.get(key).members.push(b);
  }

  const status = exitCode === null ? '' : `; exit_code=${exitCode}`;
  const header = `[compacted: ${originalLines} lines / ${originalBytes} bytes${status}${isError ? '; is_error=true' : ''}]`;
  let linesLeft = maxLines - 1;
  let bytesLeft = maxBytes - Buffer.byteLength(header, 'utf8');
  const kept = new Map();
  const collapseNotes = new Map();

  const tryKeep = (idx, diag = true) => {
    if (idx < 0 || idx >= originalLines || kept.has(idx) || linesLeft <= 0 || bytesLeft <= 0) return false;
    const formatted = `${diag ? `[L${idx + 1}] ` : ''}${lines[idx].slice(0, 220)}`;
    const cost = Buffer.byteLength(formatted, 'utf8') + 1;
    if (cost > bytesLeft) return false;
    kept.set(idx, formatted);
    linesLeft -= 1;
    bytesLeft -= cost;
    return true;
  };

  // Pass 1 (Distinct-Syndrome Quota): Guarantee 1 complete representative + stack frame per distinct syndrome!
  for (const cluster of clusters.values()) {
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
      if (tryKeep(idx, true)) lastKept = idx;
    }
    if (lastKept >= 0 && cluster.members.length >= 3 && linesLeft > 0) {
      const note = `  [syndrome-collapsed: +${cluster.members.length - 1} identical ${cluster.errClass} failures at ${cluster.loc}]`;
      const cost = Buffer.byteLength(note, 'utf8') + 1;
      if (cost <= bytesLeft) {
        collapseNotes.set(lastKept, note);
        linesLeft -= 1;
        bytesLeft -= cost;
      }
    }
  }

  // Pass 2: Preserve tail summary & head suite banners with remaining budget
  for (let i = Math.max(0, originalLines - 8); i < originalLines && linesLeft > 0; i++) tryKeep(i, false);
  for (let i = 0; i < Math.min(8, originalLines) && linesLeft > 0; i++) tryKeep(i, false);

  const outLines = [header];
  for (const idx of [...kept.keys()].sort((a, b) => a - b)) {
    outLines.push(kept.get(idx));
    if (collapseNotes.has(idx)) outLines.push(collapseNotes.get(idx));
  }
  const text = outLines.join('\n');
  return {
    changed: true,
    target: 'output',
    transform: 'compact_output',
    text,
    is_error: isError,
    exit_code: exitCode,
    original_bytes: originalBytes,
    original_lines: originalLines,
    output_bytes: Buffer.byteLength(text, 'utf8'),
    output_lines: outLines.length,
    distinct_syndromes: clusters.size,
  };
}

export function compactTestOutputForArm({ rawOutput, exitCode, arm }) {
  const payload = { text: rawOutput, exit_code: exitCode, is_error: exitCode !== 0 };
  if (arm === 'shannon-distinct-syndrome-compact-output') {
    return compactOutputShannonSyndrome(payload, { max_lines: 120, max_bytes: 8192 });
  }
  if (arm === 'wider-170line-unclustered-compact') {
    return compactOutput(payload, { max_lines: 170, max_bytes: 11600 });
  }
  return compactOutput(payload, { max_lines: 120, max_bytes: 8192 });
}
