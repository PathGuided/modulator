/**
 * Deterministic $0-LLM 1-Hop Interface Boundary Cone & Neyman-Pearson Abstention for `second-look`.
 *
 * Designed for direct drop-in integration into:
 *   - `src/harness/second-look.mjs` (`buildSecondLookPrompt` lines 40-73, `parseSecondLookPicks` lines 97-113, `runSecondLook` lines 166-226)
 *   - `src/harness/session.mjs` (`finish()` lines 326-356, skipping `reopen()` when `picks.length === 0`)
 *
 * Uses ONLY 100% repo-agnostic host signals:
 *   - `git diff HEAD` (`changedPaths` + modified hunks)
 *   - Static workspace token scan over untouched files importing/calling modified exports + imported helper signatures
 */

import { posix } from 'node:path';
import {
  buildSecondLookPrompt,
  parseSecondLookPicks,
  formatSecondLookMessage,
  specSections,
  SECOND_LOOK_MAX_CHARS,
  SECOND_LOOK_MARK,
} from '../../../src/harness/second-look.mjs';

const JS_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'return', 'throw', 'try', 'catch',
  'const', 'let', 'var', 'function', 'class', 'new', 'typeof', 'instanceof', 'require', 'module', 'exports',
]);

export function computeUnifiedGitDiff(baseFiles, liveFiles, contextLines = 3) {
  const paths = [...new Set([...Object.keys(baseFiles), ...Object.keys(liveFiles)])].sort();
  const blocks = [];
  for (const p of paths) {
    const a = baseFiles[p] ?? '';
    const b = liveFiles[p] ?? '';
    if (a === b) continue;
    const aLines = a.split('\n');
    const bLines = b.split('\n');
    let lo = 0;
    while (lo < aLines.length && lo < bLines.length && aLines[lo] === bLines[lo]) lo += 1;
    let hiA = aLines.length - 1;
    let hiB = bLines.length - 1;
    while (hiA >= lo && hiB >= lo && aLines[hiA] === bLines[hiB]) {
      hiA -= 1;
      hiB -= 1;
    }
    const start = Math.max(0, lo - contextLines);
    const endA = Math.min(aLines.length - 1, hiA + contextLines);
    const endB = Math.min(bLines.length - 1, hiB + contextLines);
    const out = [
      `diff --git a/${p} b/${p}`,
      `--- a/${p}`,
      `+++ b/${p}`,
      `@@ -${start + 1},${endA - start + 1} +${start + 1},${endB - start + 1} @@`,
    ];
    for (let i = start; i < lo; i++) out.push(` ${aLines[i]}`);
    for (let i = lo; i <= hiA; i++) out.push(`-${aLines[i]}`);
    for (let i = lo; i <= hiB; i++) out.push(`+${bLines[i]}`);
    for (let i = hiA + 1; i <= endA; i++) out.push(` ${aLines[i]}`);
    blocks.push(out.join('\n'));
  }
  return blocks.join('\n');
}

export function extractInterfaceCone(baseFiles, liveFiles, { maxLines = 55 } = {}) {
  const changedPaths = Object.keys(liveFiles)
    .filter((p) => p.startsWith('src/') && liveFiles[p] !== baseFiles[p])
    .sort();
  if (!changedPaths.length) return '';
  const changedSet = new Set(changedPaths);

  const exportedSymbols = new Set();
  const importedFiles = new Set();

  for (const p of changedPaths) {
    const src = liveFiles[p] || '';
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';

    for (const m of src.matchAll(/module\.exports\s*=\s*\{([^}]+)\}/g)) {
      for (const tok of m[1].split(',')) {
        const sym = tok.split(':')[0].trim();
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(sym) && !JS_KEYWORDS.has(sym)) {
          exportedSymbols.add(sym);
        }
      }
    }
    for (const m of src.matchAll(/exports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
      if (!JS_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
    }
    for (const m of src.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
      if (!JS_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
    }
    for (const m of src.matchAll(/(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
      if (!JS_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
    }
    for (const m of src.matchAll(/require\(\s*["'](\.[^"']+)["']\s*\)/g)) {
      const cand = posix.normalize(dir ? `${dir}/${m[1]}` : m[1]);
      if (Object.hasOwn(liveFiles, cand)) importedFiles.add(cand);
      else if (Object.hasOwn(liveFiles, `${cand}.js`)) importedFiles.add(`${cand}.js`);
      else if (Object.hasOwn(liveFiles, `${cand}/index.js`)) importedFiles.add(`${cand}/index.js`);
    }
  }

  const outLines = [];

  // 1. Untouched sibling callers/consumers referencing modified exports
  for (const [p, src] of Object.entries(liveFiles).sort()) {
    if (!p.startsWith('src/') || changedSet.has(p)) continue;
    const srcLines = src.split('\n');
    const hitIndices = [];
    for (let i = 0; i < srcLines.length; i++) {
      const line = srcLines[i];
      for (const sym of exportedSymbols) {
        if (new RegExp(`\\b${sym}\\b`).test(line)) {
          hitIndices.push(i);
          break;
        }
      }
    }
    if (hitIndices.length) {
      const snippetSet = new Set();
      for (const idx of hitIndices) {
        const from = Math.max(0, idx - 1);
        const to = Math.min(srcLines.length - 1, idx + 4);
        for (let k = from; k <= to; k++) snippetSet.add(k);
      }
      const ordered = [...snippetSet].sort((a, b) => a - b).slice(0, 14);
      outLines.push(`// Untouched workspace caller/consumer: ${p}`);
      for (const k of ordered) outLines.push(`  L${k + 1}: ${srcLines[k]}`);
    }
  }

  // 2. Untouched imported helper signatures & returns
  for (const depPath of [...importedFiles].sort()) {
    if (changedSet.has(depPath)) continue;
    const depLines = (liveFiles[depPath] || '').split('\n');
    const sigLines = [];
    for (let i = 0; i < depLines.length; i++) {
      const t = depLines[i].trim();
      if (/^(?:async\s+)?function\s+|^class\s+|^return\s+|^module\.exports\s*=/.test(t)) {
        sigLines.push(`  L${i + 1}: ${t}`);
      }
    }
    if (sigLines.length) {
      outLines.push(`// Untouched imported dependency: ${depPath}`);
      outLines.push(...sigLines.slice(0, 6));
    }
  }

  return outLines.slice(0, maxLines).join('\n');
}

export function buildSecondLookRequestForArm({ task, diff, arm, interfaceCone = '' }) {
  if (typeof diff !== 'string' || !diff.trim()) return null;
  if (task.length + diff.length > SECOND_LOOK_MAX_CHARS) return null;

  if (arm === 'stock-diff-only-second-look') {
    return buildSecondLookPrompt({ task, diff });
  }

  const sections = specSections(task);
  if (sections.length < 3) {
    throw new Error('Expected specification with >=3 headings for section-mode second look');
  }

  if (arm === 'diff-only-with-abstention') {
    return {
      mode: 'sections',
      prompt: [
        "Below are a specification and an engineer's change that implements it. The change has already passed initial checks, so focus only on subtle or combined requirements that may still be broken.",
        'You have no tools and cannot open files. Everything you need is below, so answer in this one reply.',
        'Choose 0 to 3 sections of the specification whose rules this change clearly still breaks. Read the code carefully against the rules, including exact values, error paths, and how rules combine. If no rule violation is evidenced by the code below, abstain with {"sections":[]} rather than guessing. Copy any chosen title exactly from this list:',
        sections.map((section) => `- ${section}`).join('\n'),
        'Reply with JSON only: {"sections":[{"title":"...","rule":"the rule broken","why":"what in the code breaks it"}]} or {"sections":[]}',
        task,
        `<change>\n${diff}\n</change>`,
        'Now reply once with the JSON described at the top, and nothing after it.',
      ].join('\n\n'),
    };
  }

  if (arm === 'interface-cone-abstaining-second-look') {
    return {
      mode: 'sections',
      prompt: [
        "Below are a specification, an engineer's diff (`<change>`), and a deterministic 1-hop workspace interface slice (`<interface_cone>`) showing untouched callers and imported helpers that interact with the modified exports.",
        'You have no tools and cannot open files. Everything you need is below, so answer in this one reply.',
        'Audit `<change>` against BOTH the specification rules AND the untouched callers/callees in `<interface_cone>` (checking return-value shapes, units, types, ordering, error paths, and how modules combine). Choose 0 to 3 sections that still have a concrete defect: if `<change>` and `<interface_cone>` satisfy every specification section without contradiction, abstain with {"sections":[]}; otherwise cite both the broken rule and the exact `<change>` / `<interface_cone>` mismatch. Copy any chosen title exactly from this list:',
        sections.map((section) => `- ${section}`).join('\n'),
        'Reply with JSON only: {"sections":[{"title":"...","rule":"the exact rule broken","why":"exact mismatch between <change> and spec/<interface_cone>"}]} or {"sections":[]}',
        task,
        `<change>\n${diff}\n</change>`,
        interfaceCone ? `<interface_cone>\n${interfaceCone}\n</interface_cone>` : '',
        'Now reply once with the JSON described at the top, and nothing after it.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    };
  }

  throw new Error(`Unknown second-look arm: ${arm}`);
}

function extractFirstJson(text) {
  const start = text.indexOf('{');
  let depth = 0;
  let quoted = false;
  for (let i = start; i >= 0 && i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\') i += 1;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}' && (depth -= 1) === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error('No complete JSON object');
}

export function parseSecondLookReplyForArm(piMessage, mode, arm) {
  if (arm === 'stock-diff-only-second-look') {
    const picks = parseSecondLookPicks(piMessage, mode);
    return picks ? { status: 'delivered', picks } : { status: 'failed', picks: null };
  }

  if (piMessage?.role !== 'assistant' || piMessage.stopReason !== 'stop' || !Array.isArray(piMessage.content)) {
    return { status: 'failed', picks: null };
  }
  const text = piMessage.content
    .filter((b) => b?.type === 'text')
    .map((b) => b.text)
    .join('\n');
  let parsed;
  try {
    parsed = extractFirstJson(text);
  } catch {
    return { status: 'failed', picks: null };
  }
  const key = mode === 'sections' ? 'sections' : 'requirements';
  if (!Array.isArray(parsed?.[key])) return { status: 'failed', picks: null };
  if (parsed[key].length === 0) {
    return { status: 'abstained', picks: [] };
  }
  const picks = parseSecondLookPicks(piMessage, mode);
  return picks ? { status: 'delivered', picks } : { status: 'failed', picks: null };
}

export { formatSecondLookMessage, SECOND_LOOK_MARK };
