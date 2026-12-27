// Study 1 ($0-LLM, < 3ms) Zero-Import Seam Extension to `extractInterfaceCone`
// (`src/harness/second-look.mjs`, lines 173-478) inside the exact shipped `CONE_MAX_LINES = 55` budget.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import {
  SECOND_LOOK_MARK,
  buildSecondLookPrompt,
  extractInterfaceCone,
  formatSecondLookMessage,
  parseSecondLookPicks,
} from '../../../src/harness/second-look.mjs';

export {
  SECOND_LOOK_MARK,
  buildSecondLookPrompt,
  extractInterfaceCone,
  formatSecondLookMessage,
  parseSecondLookPicks,
};

export const CONE_MAX_LINES = 55;

export const ARMS = [
  'stock-import-only-second-look-cone',
  'second-look-zero-import-checklist-prompt',
  'unified-zero-import-seam-cone',
];

const ZERO_IMPORT_CHECKLIST_PARAGRAPH =
  'Also audit <change> carefully for zero-import-edge cross-file seam drift against untouched modules that do not share direct ESM imports with <change>: (1) EventEmitter/event-bus topic names, sync vs. async dispatch, and payload field keys expected by decoupled subscribers; (2) parameterized HTTP route paths, status codes, required query/body parameters, and JSON response envelopes expected by decoupled SDK/BFF clients; and (3) SQLite CREATE/ALTER/INSERT table schemas and column names/units expected by sibling SELECT */INSERT reporting and audit queries.';

const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.next', '.nuxt', '.cache', '.turbo', '.venv', 'venv',
  'node_modules', '_build', 'deps', 'dist', 'build', 'target', 'coverage', 'vendor', '__pycache__',
]);
const SOURCE_OR_SQL_RE = /\.(?:[cm]?[jt]sx?|sql)$/i;
const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|fixtures?)\/|\.(?:test|spec|unit)\.[A-Za-z0-9]+$/i;
const MAX_FILES = 400;
const MAX_BYTES = 256 * 1024;

function collectWorkspaceSourceMap(cwd) {
  const root = resolve(cwd);
  const map = new Map();
  const queue = [root];
  while (queue.length > 0 && map.size < MAX_FILES) {
    const dir = queue.shift();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (map.size >= MAX_FILES) break;
      if (ent.name.startsWith('.')) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) queue.push(full);
      } else if (ent.isFile() && SOURCE_OR_SQL_RE.test(ent.name)) {
        const rel = relative(root, full).split(sep).join('/');
        if (TEST_PATH_RE.test(rel)) continue;
        try {
          if (lstatSync(full).size <= MAX_BYTES) {
            map.set(rel, readFileSync(full, 'utf8'));
          }
        } catch {
          // ignore unreadable
        }
      }
    }
  }
  return map;
}

function parseDiffPathsAndText(diff) {
  const changed = new Set();
  const minusLines = [];
  const hunkLines = [];
  for (const line of String(diff ?? '').split(/\r?\n/)) {
    const m = /^diff --git a\/(.+?) b\/(.+?)$/.exec(line);
    if (m) {
      const p = m[2].replace(/^"|"$/g, '');
      if (SOURCE_OR_SQL_RE.test(p) && !TEST_PATH_RE.test(p)) changed.add(p);
      continue;
    }
    if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@')) continue;
    if (line.startsWith('-')) {
      minusLines.push(line.slice(1));
      hunkLines.push(line.slice(1));
    } else if (line.startsWith('+') || line.startsWith(' ')) {
      hunkLines.push(line.slice(1));
    }
  }
  return {
    changedPaths: [...changed].sort(),
    removedDiffText: minusLines.join('\n'),
    diffHunkText: hunkLines.join('\n'),
  };
}

function extractBalanced(text, openIdx, openCh, closeCh) {
  let depth = 0;
  let quote = null;
  let esc = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return text.slice(openIdx);
}

function splitTopArgs(argBody) {
  const out = [];
  let dP = 0;
  let dB = 0;
  let dK = 0;
  let q = null;
  let esc = false;
  let start = 0;
  for (let i = 0; i < argBody.length; i += 1) {
    const ch = argBody[i];
    if (q) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === q) q = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') q = ch;
    else if (ch === '(') dP += 1;
    else if (ch === ')') dP -= 1;
    else if (ch === '{') dB += 1;
    else if (ch === '}') dB -= 1;
    else if (ch === '[') dK += 1;
    else if (ch === ']') dK -= 1;
    else if (ch === ',' && dP === 0 && dB === 0 && dK === 0) {
      out.push(argBody.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argBody.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function indexToLineIndex(text, charIdx) {
  let ln = 0;
  for (let i = 0; i < charIdx && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) ln += 1;
  }
  return ln;
}

// --- Seam A: Pub/Sub Symbolic & Literal Topic-to-Subscriber Slicing ---
function collectTopicConstants(fileMap) {
  const map = new Map();
  for (const [rel, src] of fileMap.entries()) {
    if (!/\.[cm]?[jt]sx?$/i.test(extname(rel))) continue;
    for (const m of src.matchAll(/(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:Object\.freeze\s*\(\s*)?\{/g)) {
      const obj = m[1];
      const braceIdx = m.index + m[0].lastIndexOf('{');
      const block = extractBalanced(src, braceIdx, '{', '}');
      for (const pm of block.matchAll(/\b([A-Za-z_$][\w$]*)\s*:\s*(['"`])([^'"`$]+)\2/g)) {
        map.set(`${obj}.${pm[1]}`, pm[3]);
        if (/^[A-Z0-9_]+$/.test(pm[1])) map.set(pm[1], pm[3]);
      }
    }
    for (const sm of src.matchAll(/(?:export\s+)?const\s+([A-Z][A-Z0-9_]{2,})\s*=\s*(['"`])([^'"`$]+)\2/g)) {
      map.set(sm[1], sm[3]);
    }
  }
  return map;
}

function resolveTopicCanonical(expr, topicMap) {
  const t = String(expr ?? '').trim();
  const lit = /^(['"`])([^'"`$]+)\1$/.exec(t);
  if (lit) return lit[2];
  if (topicMap.has(t)) return topicMap.get(t);
  const tail = t.includes('.') ? t.split('.').pop() : null;
  if (tail && topicMap.has(tail)) return topicMap.get(tail);
  return t;
}

function stripTopicVersion(canonical) {
  return String(canonical ?? '').replace(/\.v\d+$/i, '');
}

function extractPubSubSeamBlocks(fileMap, changedSet, removedDiffText, alreadySurfacedCallers) {
  const topicMap = collectTopicConstants(fileMap);
  const targetCanonicals = new Set();
  const targetStems = new Set();
  const emitRx = /\b([A-Za-z0-9_$.]+)\.(emit|emitAsync|publish|publishAsync|dispatch|dispatchAsync|notify)\s*\(/g;

  const harvestEmits = (src) => {
    for (const m of src.matchAll(emitRx)) {
      const pIdx = m.index + m[0].lastIndexOf('(');
      const args = splitTopArgs(extractBalanced(src, pIdx, '(', ')').slice(1, -1));
      if (!args[0]) continue;
      const can = resolveTopicCanonical(args[0], topicMap);
      if (can) {
        targetCanonicals.add(can);
        targetStems.add(stripTopicVersion(can));
      }
    }
  };

  for (const rel of changedSet) {
    const src = fileMap.get(rel);
    if (src) harvestEmits(src);
  }
  if (removedDiffText) harvestEmits(removedDiffText);
  if (targetCanonicals.size === 0) return [];

  const subRx = /\b([A-Za-z0-9_$.]+)\.(on|once|addListener|subscribe|register|handle)\s*\(/g;
  const blocks = [];

  for (const [rel, src] of fileMap.entries()) {
    if (changedSet.has(rel) || alreadySurfacedCallers.has(rel)) continue;
    if (!/\.[cm]?[jt]sx?$/i.test(extname(rel))) continue;
    const lines = src.split(/\r?\n/);
    const pickedLineIdxs = new Set();
    const matchedTopics = new Set();

    for (const m of src.matchAll(subRx)) {
      const pIdx = m.index + m[0].lastIndexOf('(');
      const paren = extractBalanced(src, pIdx, '(', ')');
      const args = splitTopArgs(paren.slice(1, -1));
      if (args.length < 2) continue;
      const subCan = resolveTopicCanonical(args[0], topicMap);
      if (!targetCanonicals.has(subCan) && !targetStems.has(stripTopicVersion(subCan))) continue;

      matchedTopics.add(subCan);
      const startLn = indexToLineIndex(src, m.index);
      const endLn = Math.min(lines.length - 1, indexToLineIndex(src, pIdx + paren.length));
      for (let k = startLn; k <= Math.min(endLn, startLn + 7); k += 1) {
        if (lines[k].trim()) pickedLineIdxs.add(k);
      }

      // If handler is a named function reference, include its signature + first 5 body lines
      const handlerTrim = args[1].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(handlerTrim)) {
        const fnRx = new RegExp(
          `^(?:export\\s+)?(?:async\\s+)?function\\s+${handlerTrim}\\b|^(?:const|let)\\s+${handlerTrim}\\s*=`,
        );
        for (let i = 0; i < lines.length; i += 1) {
          if (fnRx.test(lines[i].trim())) {
            for (let k = i; k <= Math.min(lines.length - 1, i + 5); k += 1) {
              if (lines[k].trim()) pickedLineIdxs.add(k);
            }
            break;
          }
        }
      }
    }

    if (pickedLineIdxs.size > 0) {
      const ordered = [...pickedLineIdxs].sort((a, b) => a - b).slice(0, 9);
      blocks.push([
        `// Untouched zero-import pub/sub subscriber: ${rel} (topic: ${[...matchedTopics].join(', ')})`,
        ...ordered.map((k) => `  L${k + 1}: ${lines[k].slice(0, 140)}`),
      ]);
    }
  }
  return blocks;
}

// --- Seam B: Parameterized HTTP Route <-> Decoupled SDK/BFF Client Slicing ---
export function normalizeUriTemplate(rawPath) {
  let s = String(rawPath ?? '').trim();
  if (!s) return null;
  s = s.replace(/^\$\{[^}]+\}/, '').replace(/^https?:\/\/[^/]+/i, '');
  const qIdx = s.indexOf('?');
  if (qIdx !== -1) s = s.slice(0, qIdx);
  if (!s.startsWith('/')) return null;
  const segs = s
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (
        seg.startsWith(':') ||
        /^\{[^}]+\}$/.test(seg) ||
        seg.includes('${') ||
        seg === '([^/]+)'
      ) {
        return '*';
      }
      return seg;
    });
  return segs.length > 0 ? '/' + segs.join('/') : null;
}

function extractServerHttpRoutes(text) {
  const routes = [];
  const src = String(text ?? '');
  for (const m of src.matchAll(/\bmethod\s*:\s*['"]([A-Za-z]+)['"]\s*,\s*path\s*:\s*['"]([^'"]+)['"]/g)) {
    const norm = normalizeUriTemplate(m[2]);
    if (norm) routes.push({ method: m[1].toUpperCase(), norm });
  }
  for (const m of src.matchAll(/\b(?:router|app|server|fastify|hono|api)\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]/gi)) {
    const norm = normalizeUriTemplate(m[2]);
    if (norm) routes.push({ method: m[1].toUpperCase(), norm });
  }
  for (const m of src.matchAll(/\b(?:addRoute|registerRoute|defineRoute|route)\s*\(\s*['"]([A-Za-z]+)['"]\s*,\s*['"]([^'"]+)['"]/gi)) {
    const norm = normalizeUriTemplate(m[2]);
    if (norm) routes.push({ method: m[1].toUpperCase(), norm });
  }
  return routes;
}

function extractClientHttpSites(src) {
  const text = String(src ?? '');
  const sites = [];

  for (const m of text.matchAll(
    /\b(?:httpRequest|requestJson|sendRequest|callApi)\s*\(\s*['"]([A-Za-z]+)['"]\s*,\s*(?:`([^`]+)`|['"]([^'"]+)['"])/g,
  )) {
    const norm = normalizeUriTemplate(m[2] ?? m[3]);
    if (norm) sites.push({ method: m[1].toUpperCase(), norm, lineIdx: indexToLineIndex(text, m.index) });
  }

  for (const m of text.matchAll(
    /\b(?:(?:this\.)?(?:apiClient|client|httpClient|http|sdkClient|bffClient|transport|axios|ky))\.(get|post|put|patch|delete)\s*\(\s*(?:`([^`]+)`|['"]([^'"]+)['"])/gi,
  )) {
    const norm = normalizeUriTemplate(m[2] ?? m[3]);
    if (norm) sites.push({ method: m[1].toUpperCase(), norm, lineIdx: indexToLineIndex(text, m.index) });
  }

  for (const m of text.matchAll(/\bfetch\s*\(\s*(?:`([^`]+)`|['"]([^'"]+)['"])/g)) {
    const norm = normalizeUriTemplate(m[1] ?? m[2]);
    if (norm) {
      const win = text.slice(m.index, Math.min(text.length, m.index + 260));
      const mm = /\bmethod\s*:\s*['"]([A-Za-z]+)['"]/.exec(win);
      sites.push({
        method: (mm ? mm[1] : 'GET').toUpperCase(),
        norm,
        lineIdx: indexToLineIndex(text, m.index),
      });
    }
  }
  return sites;
}

function extractHttpSeamBlocks(fileMap, changedSet, removedDiffText, diffHunkText, alreadySurfacedCallers) {
  const hunkKeys = new Set();
  for (const r of extractServerHttpRoutes(diffHunkText)) {
    hunkKeys.add(`${r.method} ${r.norm}`);
  }
  const targetKeys = new Set(hunkKeys);
  const targetPaths = new Set();
  const harvest = (src) => {
    for (const r of extractServerHttpRoutes(src)) {
      targetKeys.add(`${r.method} ${r.norm}`);
      targetPaths.add(r.norm);
    }
  };
  for (const rel of changedSet) {
    const src = fileMap.get(rel);
    if (src) harvest(src);
  }
  if (removedDiffText) harvest(removedDiffText);
  if (targetKeys.size === 0) return [];

  const primaryBlocks = [];
  const secondaryBlocks = [];
  for (const [rel, src] of fileMap.entries()) {
    if (changedSet.has(rel) || alreadySurfacedCallers.has(rel)) continue;
    if (!/\.[cm]?[jt]sx?$/i.test(extname(rel))) continue;
    if (extractServerHttpRoutes(src).length > 0 && extractClientHttpSites(src).length === 0) continue;
    const sites = extractClientHttpSites(src).filter(
      (s) => targetKeys.has(`${s.method} ${s.norm}`) || targetPaths.has(s.norm),
    );
    if (sites.length === 0) continue;

    const hitsHunkRoute = sites.some((s) => hunkKeys.has(`${s.method} ${s.norm}`));
    const lines = src.split(/\r?\n/);
    const picked = new Set();
    const labels = new Set();
    for (const s of sites) {
      labels.add(`${s.method} ${s.norm}`);
      const lo = Math.max(0, s.lineIdx - 1);
      const hi = Math.min(lines.length - 1, s.lineIdx + 10);
      for (let k = lo; k <= hi; k += 1) {
        if (lines[k].trim()) picked.add(k);
      }
    }
    const ordered = [...picked].sort((a, b) => a - b).slice(0, 11);
    const block = [
      `// Untouched zero-import HTTP consumer: ${rel} (${[...labels].join(', ')})`,
      ...ordered.map((k) => `  L${k + 1}: ${lines[k].slice(0, 140)}`),
    ];
    if (hitsHunkRoute) primaryBlocks.push(block);
    else secondaryBlocks.push(block);
  }
  return [...primaryBlocks, ...secondaryBlocks];
}

// --- Seam C: SQLite / SQL Table Schema & Writer <-> Reader/Insert/Projector Slicing ---
const SQL_STOP_TABLES = new Set(['select', 'where', 'values', 'set', 'table', 'index', 'exists', 'not', 'into']);

function extractModifiedSqlTables(src) {
  const tables = new Set();
  const text = String(src ?? '');
  const patterns = [
    /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?([A-Za-z_][\w]*)["'`]?/gi,
    /\bALTER\s+TABLE\s+["'`]?([A-Za-z_][\w]*)["'`]?/gi,
    /\bINSERT\s+(?:OR\s+(?:REPLACE|IGNORE|ABORT|FAIL|ROLLBACK)\s+)?INTO\s+["'`]?([A-Za-z_][\w]*)["'`]?/gi,
    /\bUPDATE\s+["'`]?([A-Za-z_][\w]*)["'`]?\s+SET\b/gi,
  ];
  for (const rx of patterns) {
    for (const m of text.matchAll(rx)) {
      const tbl = m[1].toLowerCase();
      if (tbl.length >= 3 && !SQL_STOP_TABLES.has(tbl)) tables.add(tbl);
    }
  }
  return tables;
}

function extractSqlSeamBlocks(fileMap, changedSet, removedDiffText, alreadySurfacedCallers) {
  const targetTables = new Set();
  for (const rel of changedSet) {
    const src = fileMap.get(rel);
    if (src) {
      for (const t of extractModifiedSqlTables(src)) targetTables.add(t);
    }
  }
  if (removedDiffText) {
    for (const t of extractModifiedSqlTables(removedDiffText)) targetTables.add(t);
  }
  if (targetTables.size === 0) return [];

  const blocks = [];
  for (const [rel, src] of fileMap.entries()) {
    if (changedSet.has(rel) || alreadySurfacedCallers.has(rel)) continue;
    const lines = src.split(/\r?\n/);
    const picked = new Set();
    const hitTables = new Set();

    for (const tbl of targetTables) {
      const tblRx = new RegExp(`\\b(?:FROM|JOIN|INTO|UPDATE)\\s+["'\`]?${tbl}["'\`]?\\b`, 'i');
      if (!tblRx.test(src)) continue;
      for (let i = 0; i < lines.length; i += 1) {
        if (tblRx.test(lines[i])) {
          hitTables.add(tbl);
          const lo = Math.max(0, i - 1);
          const hi = Math.min(lines.length - 1, i + 9);
          for (let k = lo; k <= hi; k += 1) {
            if (lines[k].trim()) picked.add(k);
          }
        }
      }
      // Also capture any `row.<col>` or destructured row projection lines in the same file
      for (let i = 0; i < lines.length; i += 1) {
        if (/\b(?:row|record|item|r)\.[A-Za-z_][\w]*\b/.test(lines[i])) {
          picked.add(i);
        }
      }
    }

    if (picked.size > 0) {
      const ordered = [...picked].sort((a, b) => a - b).slice(0, 10);
      blocks.push([
        `// Untouched zero-import SQL table consumer: ${rel} (table: ${[...hitTables].join(', ')})`,
        ...ordered.map((k) => `  L${k + 1}: ${lines[k].slice(0, 140)}`),
      ]);
    }
  }
  return blocks;
}

function splitConeIntoBlocks(coneText) {
  const callerBlocks = [];
  const depBlocks = [];
  if (!coneText || !coneText.trim()) return { callerBlocks, depBlocks };
  let cur = null;
  let curKind = null;
  for (const line of coneText.split('\n')) {
    if (line.startsWith('// Untouched imported dependency:')) {
      if (cur) (curKind === 'dep' ? depBlocks : callerBlocks).push(cur);
      cur = [line];
      curKind = 'dep';
    } else if (line.startsWith('// ')) {
      if (cur) (curKind === 'dep' ? depBlocks : callerBlocks).push(cur);
      cur = [line];
      curKind = 'caller';
    } else if (cur) {
      cur.push(line);
    }
  }
  if (cur) (curKind === 'dep' ? depBlocks : callerBlocks).push(cur);
  return { callerBlocks, depBlocks };
}

function packBlocksFairly(blocks, budget) {
  if (budget <= 0 || blocks.length === 0) return [];
  const perBlock = blocks.map((b) => [b[0]]);
  let used = blocks.filter((_, idx) => idx < Math.floor(budget / 2)).length;
  const activeCount = Math.min(blocks.length, Math.floor(budget / 2));
  if (activeCount === 0) return [];
  const selected = perBlock.slice(0, activeCount);
  used = activeCount;

  let cursor = 1;
  while (used < budget) {
    let added = false;
    for (let bIdx = 0; bIdx < activeCount && used < budget; bIdx += 1) {
      if (cursor < blocks[bIdx].length) {
        selected[bIdx].push(blocks[bIdx][cursor]);
        used += 1;
        added = true;
      }
    }
    if (!added) break;
    cursor += 1;
  }
  return selected.flat();
}

export function extractZeroImportSeamBlocksFromMap(fileMap, diff, alreadySurfacedCallers = new Set()) {
  const { changedPaths, removedDiffText, diffHunkText } = parseDiffPathsAndText(diff);
  if (changedPaths.length === 0) return [];
  const changedSet = new Set(changedPaths);
  return [
    ...extractPubSubSeamBlocks(fileMap, changedSet, removedDiffText, alreadySurfacedCallers),
    ...extractHttpSeamBlocks(fileMap, changedSet, removedDiffText, diffHunkText, alreadySurfacedCallers),
    ...extractSqlSeamBlocks(fileMap, changedSet, removedDiffText, alreadySurfacedCallers),
  ];
}

/**
 * Unified `< 3ms` `$0-LLM` interface cone slicer: extends shipped `extractInterfaceCone`
 * (`src/harness/second-look.mjs`) with zero-import pub/sub, parameterized HTTP route, and
 * SQL table seam consumers strictly inside the exact same `CONE_MAX_LINES = 55` budget.
 */
export function extractUnifiedZeroImportSeamCone(cwd, diff, { maxLines = CONE_MAX_LINES } = {}) {
  const stockCone = extractInterfaceCone(cwd, diff, { maxLines });
  if (!cwd || typeof diff !== 'string' || !diff.trim() || maxLines <= 0) return stockCone;

  const { changedPaths } = parseDiffPathsAndText(diff);
  if (changedPaths.length === 0) return stockCone;

  const fileMap = collectWorkspaceSourceMap(cwd);
  const alreadySurfacedCallers = new Set();
  for (const m of stockCone.matchAll(/^\/\/ Untouched workspace caller\/consumer:\s*([^\s(]+)/gm)) {
    alreadySurfacedCallers.add(m[1].trim());
  }

  const seamBlocks = extractZeroImportSeamBlocksFromMap(fileMap, diff, alreadySurfacedCallers);

  if (seamBlocks.length === 0) return stockCone;

  const { callerBlocks, depBlocks } = splitConeIntoBlocks(stockCone);
  const seamRawLen = seamBlocks.reduce((s, b) => s + b.length, 0);
  const depRawLen = depBlocks.reduce((s, b) => s + b.length, 0);
  const callerRawLen = callerBlocks.reduce((s, b) => s + b.length, 0);

  // Fair budget reservation inside CONE_MAX_LINES = 55 so zero-import seams, direct ESM callers,
  // and untouched imported dependencies never starve one another.
  const seamReserve = Math.min(seamRawLen, Math.max(18, Math.floor(maxLines * 0.52)));
  const depReserve = Math.min(depRawLen, Math.floor(maxLines * 0.22));
  const callerReserve = Math.min(callerRawLen, maxLines - seamReserve - depReserve);

  let leftover = maxLines - (seamReserve + depReserve + callerReserve);
  const seamExtra = Math.min(Math.max(0, seamRawLen - seamReserve), leftover);
  leftover -= seamExtra;
  const callerExtra = Math.min(Math.max(0, callerRawLen - callerReserve), leftover);
  leftover -= callerExtra;
  const depExtra = Math.min(Math.max(0, depRawLen - depReserve), leftover);

  const seamLines = packBlocksFairly(seamBlocks, seamReserve + seamExtra);
  const callerLines = packBlocksFairly(callerBlocks, callerReserve + callerExtra);
  const depLines = packBlocksFairly(depBlocks, depReserve + depExtra);

  return [...seamLines, ...callerLines, ...depLines].slice(0, maxLines).join('\n');
}

export function buildSecondLookRequestForArm({ arm, task, diff, cwd, maxLines = CONE_MAX_LINES }) {
  if (!ARMS.includes(arm)) throw new Error(`Unknown arm: ${arm}`);
  const interfaceCone =
    arm === 'unified-zero-import-seam-cone'
      ? extractUnifiedZeroImportSeamCone(cwd, diff, { maxLines })
      : extractInterfaceCone(cwd, diff, { maxLines });

  const baseReq = buildSecondLookPrompt({ task, diff, interfaceCone });
  if (!baseReq) return null;

  if (arm === 'second-look-zero-import-checklist-prompt') {
    const marker = 'Copy each title exactly from this list:';
    const injected = baseReq.prompt.includes(marker)
      ? baseReq.prompt.replace(marker, `${ZERO_IMPORT_CHECKLIST_PARAGRAPH}\n\n${marker}`)
      : `${ZERO_IMPORT_CHECKLIST_PARAGRAPH}\n\n${baseReq.prompt}`;
    return {
      mode: baseReq.mode,
      prompt: injected,
      interfaceCone,
    };
  }

  return {
    mode: baseReq.mode,
    prompt: baseReq.prompt,
    interfaceCone,
  };
}
