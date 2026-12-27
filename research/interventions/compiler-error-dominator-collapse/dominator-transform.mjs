// Repo-agnostic Fault-Propagation Dominator & Cascade-Collapse Output Transform
// Prototype drop-in upgrade for src/transforms/compact-output.mjs on compiler/check outputs.
// Zero LLM tokens, zero filesystem reads, zero directory-name heuristics.

import { posix } from 'node:path';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';

const RE_STRUCTURED_DIAG =
  /^([^\s:(]+)(?:\((\d+),(\d+)\)|:(\d+):(\d+))\s*(?:-\s*)?error\s+([A-Z]+\d*|[A-Z_]+):\s*(.+)$/i;
const RE_REL_MODULE = /['"`](\.\.?\/[^'"`\s]+)['"`]/g;
const RE_QUOTED_SYM = /['"`]([A-Za-z_$][A-Za-z0-9_$.]*)['"`]/;

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const norm = text.replace(/\r\n/g, '\n');
  const raw = norm.split('\n');
  if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();
  return raw;
}

/**
 * Arm 1 (`raw-middle-cut-output`): Shipped `src/transforms/compact-output.mjs` baseline.
 */
export function rawMiddleCutOutput(payload, params = { max_lines: 24 }) {
  return compactOutput(payload, params).text;
}

/**
 * Arm 2 (`first-k-head-truncation`): Naive top-K head truncation control.
 */
export function firstKHeadTruncation(payload, params = { max_lines: 24 }) {
  const maxLines = params?.max_lines ?? 24;
  const lines = splitLines(payload?.text ?? '');
  if (lines.length <= maxLines) return payload?.text ?? '';
  const kept = lines.slice(0, maxLines - 1);
  kept.push(`[head-truncated: omitted ${lines.length - (maxLines - 1)} remaining lines; exit_code=${payload?.exit_code ?? 1}]`);
  return kept.join('\n');
}

/**
 * Arm 3 (`dominator-cascade-collapse`): Lengauer-Tarjan / Fault-Propagation Dominator Ranker
 * & Multi-File Cascade Equivalence-Class Collapser.
 */
export function dominatorCascadeCollapse(payload, params = { max_lines: 24 }) {
  const maxLines = params?.max_lines ?? 24;
  const rawText = payload?.text ?? '';
  const lines = splitLines(rawText);
  if (lines.length <= maxLines) return rawText;

  const parsed = [];
  const otherSummaryLines = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(RE_STRUCTURED_DIAG);
    if (m) {
      const file = m[1];
      const lineNo = Number(m[2] ?? m[4] ?? 1);
      const colNo = Number(m[3] ?? m[5] ?? 1);
      const code = m[6].toUpperCase();
      const message = m[7];
      const refs = [];
      for (const rm of message.matchAll(RE_REL_MODULE)) {
        refs.push(posix.normalize(posix.join(posix.dirname(file), rm[1])));
      }
      const symMatch = message.match(RE_QUOTED_SYM);
      const sym = symMatch ? symMatch[1] : message.replace(/['"`][^'"`]*['"`]/g, '?').slice(0, 40);
      parsed.push({
        idx: i,
        raw: lines[i],
        file,
        lineNo,
        colNo,
        code,
        message,
        refs,
        cascadeKey: `${code}::${sym}`,
        sym,
      });
    } else if (/^Found \d+ errors?/i.test(lines[i])) {
      otherSummaryLines.push(lines[i]);
    }
  }

  if (parsed.length < 4) {
    return compactOutput(payload, params).text;
  }

  // 1. Build directed fault-dominator graph: if diagnostic in file `v` references relative module `u`,
  //    then `u` dominates `v` (`u -> v`).
  const allFiles = new Set(parsed.map((d) => d.file));
  for (const d of parsed) for (const r of d.refs) allFiles.add(r);

  const downAdj = new Map([...allFiles].map((f) => [f, new Set()]));
  const upInDeg = new Map([...allFiles].map((f) => [f, 0]));

  for (const d of parsed) {
    for (const target of d.refs) {
      if (target !== d.file && !downAdj.get(target).has(d.file)) {
        downAdj.get(target).add(d.file);
        upInDeg.set(d.file, (upInDeg.get(d.file) ?? 0) + 1);
      }
    }
  }

  // Compute dominator depth (shortest path from undominated roots `upInDeg === 0`) and transitive downstream reach
  const domDepth = new Map([...allFiles].map((f) => [f, upInDeg.get(f) === 0 ? 0 : 99]));
  const queue = [...allFiles].filter((f) => upInDeg.get(f) === 0);
  for (let qi = 0; qi < queue.length; qi++) {
    const u = queue[qi];
    const du = domDepth.get(u);
    for (const v of downAdj.get(u) || []) {
      if (du + 1 < domDepth.get(v)) {
        domDepth.set(v, du + 1);
        queue.push(v);
      }
    }
  }

  const downReach = new Map();
  for (const f of allFiles) {
    const seen = new Set();
    const stk = [...(downAdj.get(f) || [])];
    while (stk.length) {
      const cur = stk.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const nxt of downAdj.get(cur) || []) stk.push(nxt);
    }
    downReach.set(f, seen.size);
  }

  // 2. Identify multi-file cascade equivalence classes (>= 3 distinct files sharing `code::sym`)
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

  const isSyntaxCode = (c) => /^TS1\d{3}$|^E_SYNTAX$/i.test(c);

  // Rank individual diagnostics: syntax/undominated roots -> higher downstream reach -> non-cascade unique definitions -> line order
  const ranked = [...parsed].sort((a, b) => {
    const sa = isSyntaxCode(a.code) ? 0 : 1;
    const sb = isSyntaxCode(b.code) ? 0 : 1;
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

  // 3. Emit bounded output within `maxLines`, collapsing repeated multi-file cascades
  const out = [
    `[dominator-compacted: ${lines.length} lines -> root-first fault order; exit_code=${payload?.exit_code ?? 1}]`,
  ];
  const emittedCascades = new Set();
  const budget = maxLines - (otherSummaryLines.length > 0 ? 1 : 0);

  for (const d of ranked) {
    if (out.length >= budget) break;
    const group = diagsByCascade.get(d.cascadeKey);
    const groupFiles = filesByCascade.get(d.cascadeKey);
    if (groupFiles.size >= 3) {
      if (emittedCascades.has(d.cascadeKey)) continue;
      emittedCascades.add(d.cascadeKey);
      out.push(`[L${d.idx + 1}] ${d.raw}`);
      if (out.length < budget && group.length > 1) {
        const targetHint = d.refs.length ? ` (referencing ${d.refs[0]})` : '';
        out.push(
          `  [cascade-collapsed: +${group.length - 1} downstream ${d.code} diagnostics for '${d.sym}' across ${groupFiles.size} files${targetHint}]`,
        );
      }
    } else {
      out.push(`[L${d.idx + 1}] ${d.raw}`);
    }
  }

  if (otherSummaryLines.length > 0 && out.length < maxLines) {
    out.push(otherSummaryLines[otherSummaryLines.length - 1]);
  }
  return out.slice(0, maxLines).join('\n');
}
