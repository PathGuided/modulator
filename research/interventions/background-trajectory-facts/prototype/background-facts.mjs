// $0-LLM Background Trajectory-Conditioned Program-Fact & Shadow Verification Engine.
//
// Maintains an incremental multi-language symbol/call/seam/test-cone graph (JS/TS, Python,
// Go, Rust, Elixir), intersects diff-induced obligations against the agent's live read/test
// trajectory so already-inspected callers and verified tests emit zero bytes, and runs
// speculative diff_sha256-keyed shadow test + Node V8 diff-branch coverage in the background
// while the LLM is thinking.

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isTestFilePath } from '../../../../src/habit-guards.mjs';
import { copyProject } from '../../../../src/adapters/pi/witness.mjs';
import { createBackgroundJob } from './background-job.mjs';
import { checkoutRoot, isPathOutsideCheckout, resolveInsideCheckout } from '../../../../src/adapters/pi/observations.mjs';

const execFileAsync = promisify(execFile);

export const BACKGROUND_FACTS_MARK = '[modulator background-facts]';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'dist', 'build', 'out',
  'target', '.next', '.nuxt', '.cache', 'vendor', 'coverage', 'tmp', '__pycache__', '.venv', 'venv',
]);

const SUPPORTED_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.go', '.rs', '.ex', '.exs',
]);

const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);

const DEFAULT_MAX_FILES = 600;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024;
const DEFAULT_SHADOW_TIMEOUT_MS = 12_000;
const DEFAULT_DEBOUNCE_MS = 120;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function getLineText(lines, lineNo) {
  return String(lines[lineNo - 1] ?? '').trim().slice(0, 140);
}

function languageForPath(relPath) {
  const ext = extname(relPath).toLowerCase();
  if (JS_EXTS.has(ext)) return 'js';
  if (ext === '.py') return 'python';
  if (ext === '.go') return 'go';
  if (ext === '.rs') return 'rust';
  if (ext === '.ex' || ext === '.exs') return 'elixir';
  return 'other';
}

function extractExports(relPath, source) {
  const lang = languageForPath(relPath);
  const exportsList = [];
  const seen = new Set();
  const add = (name, idx) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    exportsList.push({ name, line: lineNumberAt(source, idx) });
  };

  if (lang === 'js') {
    for (const m of source.matchAll(
      /^[ \t]*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm,
    )) {
      add(m[1], m.index);
    }
    for (const m of source.matchAll(/^[ \t]*export\s*\{([^}]+)\}(?!\s*from\b)/gm)) {
      for (const part of m[1].split(',')) {
        const sm = /^\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(part);
        if (sm) add(sm[2] || sm[1], m.index);
      }
    }
    for (const m of source.matchAll(/^[ \t]*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gm)) {
      add(m[1], m.index);
    }
  } else if (lang === 'python') {
    for (const m of source.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/gm)) {
      if (!m[1].startsWith('_')) add(m[1], m.index);
    }
  } else if (lang === 'go') {
    for (const m of source.matchAll(/^func\s+(?:\([^)]+\)\s+)?([A-Z][A-Za-z0-9_]*)\s*\(/gm)) {
      add(m[1], m.index);
    }
    for (const m of source.matchAll(/^type\s+([A-Z][A-Za-z0-9_]*)\b/gm)) {
      add(m[1], m.index);
    }
  } else if (lang === 'rust') {
    for (const m of source.matchAll(/^[ \t]*pub(?:\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm)) {
      add(m[1], m.index);
    }
  } else if (lang === 'elixir') {
    for (const m of source.matchAll(/^[ \t]*(?:defmodule|def)\s+([A-Za-z_][A-Za-z0-9_.]*)/gm)) {
      add(m[1], m.index);
    }
  }
  return exportsList;
}

function extractRawImports(relPath, source) {
  const lang = languageForPath(relPath);
  const imports = []; // { spec, symbols: [{ imported, local }], isReexport: boolean, wildcard: boolean }

  if (lang === 'js') {
    for (const m of source.matchAll(
      /^[ \t]*(import|export)\s+([\s\S]{0,240}?)\s+from\s+['"]([^'"]+)['"]/gm,
    )) {
      const kind = m[1];
      const clause = m[2].trim();
      const spec = m[3];
      const isReexport = kind === 'export';
      const wildcard = /^\*/.test(clause);
      const symbols = [];
      const brace = /\{([^}]+)\}/.exec(clause);
      if (brace) {
        for (const item of brace[1].split(',')) {
          const sm = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(item);
          if (sm) symbols.push({ imported: sm[1], local: sm[2] || sm[1] });
        }
      }
      const defMatch = /^(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s*,|\s*$)/.exec(clause);
      if (defMatch && defMatch[1] !== 'type') {
        symbols.push({ imported: 'default', local: defMatch[1] });
      }
      imports.push({ spec, symbols, isReexport, wildcard });
    }
    for (const m of source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      imports.push({ spec: m[1], symbols: [], isReexport: false, wildcard: true });
    }
  } else if (lang === 'python') {
    for (const m of source.matchAll(/^[ \t]*from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\s+([^\n#]+)/gm)) {
      const spec = m[1];
      const symbols = [];
      for (const item of m[2].replace(/[()]/g, '').split(',')) {
        const sm = /^\s*([A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?\s*$/.exec(item);
        if (sm) symbols.push({ imported: sm[1], local: sm[2] || sm[1] });
      }
      imports.push({ spec, symbols, isReexport: basename(relPath) === '__init__.py', wildcard: m[2].includes('*') });
    }
    for (const m of source.matchAll(/^[ \t]*import\s+([A-Za-z_][A-Za-z0-9_.]*)/gm)) {
      imports.push({ spec: m[1], symbols: [], isReexport: false, wildcard: true });
    }
  } else if (lang === 'go') {
    for (const m of source.matchAll(/"([^"\n]+)"/g)) {
      if (m[1].includes('/')) imports.push({ spec: m[1], symbols: [], isReexport: false, wildcard: true });
    }
  } else if (lang === 'rust') {
    for (const m of source.matchAll(/^[ \t]*(pub\s+)?use\s+(?:crate|super|self)::([A-Za-z0-9_:{}*,\s]+);/gm)) {
      const isReexport = Boolean(m[1]);
      const raw = m[2].trim();
      const modPart = raw.split('::')[0];
      const symbols = [];
      const brace = /\{([^}]+)\}/.exec(raw);
      if (brace) {
        for (const s of brace[1].split(',').map((x) => x.trim()).filter(Boolean)) {
          if (s !== 'self' && s !== '*') symbols.push({ imported: s, local: s });
        }
      } else {
        const tail = raw.split('::').at(-1);
        if (tail && tail !== '*') symbols.push({ imported: tail, local: tail });
      }
      imports.push({ spec: modPart, symbols, isReexport, wildcard: raw.includes('*') });
    }
    for (const m of source.matchAll(/^[ \t]*(?:pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/gm)) {
      imports.push({ spec: m[1], symbols: [], isReexport: false, wildcard: true });
    }
  } else if (lang === 'elixir') {
    for (const m of source.matchAll(/^[ \t]*(?:alias|import|use)\s+([A-Z][A-Za-z0-9_.]*)/gm)) {
      imports.push({ spec: m[1], symbols: [], isReexport: false, wildcard: true });
    }
  }
  return imports;
}

function extractSeams(source) {
  const seams = [];
  const seen = new Set();
  const add = (kind, key, idx) => {
    const id = `${kind}:${key}`;
    if (seen.has(id)) return;
    seen.add(id);
    seams.push({ kind, key, id, line: lineNumberAt(source, idx) });
  };

  // HTTP routes: '/api/...' or '/v1/...'
  for (const m of source.matchAll(/['"`](\/(?:api|v\d+)\/[A-Za-z0-9_/:.-]+)['"`]/g)) {
    const normalized = m[1].replace(/\/:[A-Za-z0-9_]+/g, '/:param').replace(/\$\{[^}]+\}/g, ':param');
    add('http_route', normalized, m.index);
  }
  // Pub/sub events: emit/on/publish/subscribe('topic.name')
  for (const m of source.matchAll(/\b(?:emit|on|once|publish|subscribe|dispatchEvent)\(\s*['"`]([a-zA-Z][a-zA-Z0-9_.:-]{2,64})['"`]/g)) {
    add('event_topic', m[1], m.index);
  }
  // SQL table seams: CREATE TABLE / FROM / INTO / UPDATE
  for (const m of source.matchAll(/\b(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|FROM|INTO|UPDATE)\s+[`"]?([a-z][a-z0-9_]{2,48})[`"]?/gi)) {
    const tbl = m[1].toLowerCase();
    if (!['select', 'where', 'values', 'set', 'null', 'true', 'false', 'table', 'index'].includes(tbl)) {
      add('sql_table', tbl, m.index);
    }
  }
  return seams;
}

function resolveImportTarget(fromRel, spec, fileSet, moduleIndex) {
  const lang = languageForPath(fromRel);
  const fromDir = posix.dirname(fromRel);

  if (lang === 'js') {
    if (!spec.startsWith('.')) return null;
    const joined = posix.normalize(fromDir === '.' ? spec : posix.join(fromDir, spec));
    const stem = joined.replace(/\.(?:[cm]?js|tsx?)$/, '');
    const candidates = [
      joined,
      `${stem}.mjs`, `${stem}.js`, `${stem}.cjs`, `${stem}.ts`, `${stem}.tsx`, `${stem}.jsx`,
      `${stem}/index.mjs`, `${stem}/index.js`, `${stem}/index.ts`, `${stem}/index.tsx`,
    ];
    return candidates.find((c) => fileSet.has(c)) ?? null;
  }

  if (lang === 'python') {
    if (spec.startsWith('.')) {
      let dots = 0;
      while (spec[dots] === '.') dots += 1;
      let base = fromDir === '.' ? '' : fromDir;
      for (let i = 1; i < dots; i += 1) base = posix.dirname(base);
      const rest = spec.slice(dots).replace(/\./g, '/');
      const stem = posix.normalize(base && base !== '.' ? (rest ? `${base}/${rest}` : base) : rest);
      const candidates = [`${stem}.py`, `${stem}/__init__.py`];
      return candidates.find((c) => fileSet.has(c)) ?? null;
    }
    const slash = spec.replace(/\./g, '/');
    const candidates = [
      `${slash}.py`, `${slash}/__init__.py`,
      `src/${slash}.py`, `src/${slash}/__init__.py`,
    ];
    return candidates.find((c) => fileSet.has(c)) ?? null;
  }

  if (lang === 'rust') {
    const candidates = [
      posix.join(fromDir === '.' ? '' : fromDir, `${spec}.rs`),
      posix.join(fromDir === '.' ? '' : fromDir, `${spec}/mod.rs`),
      `src/${spec}.rs`,
      `src/${spec}/mod.rs`,
    ].map((c) => posix.normalize(c));
    return candidates.find((c) => fileSet.has(c)) ?? null;
  }

  if (lang === 'go') {
    const pkgName = spec.split('/').at(-1);
    return moduleIndex.get(`go:${pkgName}`) ?? null;
  }

  if (lang === 'elixir') {
    return moduleIndex.get(`ex:${spec}`) ?? null;
  }

  return null;
}

/**
 * Parse a single file into structural facts (exports, imports, seams, lines).
 */
function parseFileNode(relPath, content) {
  const rel = toPosix(relPath);
  const text = String(content ?? '').replace(/\r\n/g, '\n');
  return {
    path: rel,
    lang: languageForPath(rel),
    isTest: isTestFilePath(rel),
    content: text,
    lines: text.split('\n'),
    exports: extractExports(rel, text),
    rawImports: extractRawImports(rel, text),
    seams: extractSeams(text),
  };
}

/**
 * Build an incremental, multi-language workspace program graph from disk or an in-memory map.
 */
export function buildWorkspaceProgramGraph(cwdOrFiles, { maxFiles = DEFAULT_MAX_FILES, maxFileBytes = DEFAULT_MAX_FILE_BYTES } = {}) {
  const nodes = new Map();

  if (typeof cwdOrFiles === 'string') {
    const root = resolve(cwdOrFiles);
    const stack = [''];
    while (stack.length > 0 && nodes.size < maxFiles) {
      const relDir = stack.pop();
      const absDir = relDir ? join(root, relDir) : root;
      let entries;
      try {
        entries = readdirSync(absDir, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
          continue;
        }
        if (!ent.isFile() || !SUPPORTED_EXTS.has(extname(ent.name).toLowerCase())) continue;
        const abs = join(root, rel);
        try {
          const st = lstatSync(abs);
          if (st.size > maxFileBytes) continue;
          const text = readFileSync(abs, 'utf8');
          if (!text.includes('\u0000')) {
            nodes.set(toPosix(rel), parseFileNode(rel, text));
          }
        } catch {
          continue;
        }
      }
    }
  } else if (cwdOrFiles && typeof cwdOrFiles === 'object') {
    const entries = cwdOrFiles instanceof Map ? [...cwdOrFiles.entries()] : Object.entries(cwdOrFiles);
    for (const [rel, text] of entries) {
      if (nodes.size >= maxFiles) break;
      const norm = toPosix(rel);
      if (!SUPPORTED_EXTS.has(extname(norm).toLowerCase())) continue;
      if (typeof text !== 'string' || text.length > maxFileBytes || text.includes('\u0000')) continue;
      nodes.set(norm, parseFileNode(norm, text));
    }
  }

  const graph = {
    nodes,
    imports: new Map(),         // file -> Set<targetFile>
    reverseImports: new Map(),  // targetFile -> Set<importerFile>
    reexports: new Map(),       // barrelFile -> [{ targetFile, symbols, wildcard }]
    seamPeers: new Map(),       // seamId -> Set<file>
    fileSeams: new Map(),       // file -> Set<seamId>
    builtAtMs: Date.now(),
    updateFile(relPath, content) {
      const norm = toPosix(relPath);
      if (content == null) {
        nodes.delete(norm);
      } else if (SUPPORTED_EXTS.has(extname(norm).toLowerCase())) {
        nodes.set(norm, parseFileNode(norm, content));
      }
      relink();
    },
  };

  function relink() {
    graph.imports.clear();
    graph.reverseImports.clear();
    graph.reexports.clear();
    graph.seamPeers.clear();
    graph.fileSeams.clear();

    const fileSet = new Set(nodes.keys());
    const moduleIndex = new Map();
    for (const [rel, node] of nodes) {
      if (node.lang === 'go') {
        const dirName = basename(dirname(rel));
        if (dirName && dirName !== '.') moduleIndex.set(`go:${dirName}`, rel);
      } else if (node.lang === 'elixir') {
        for (const exp of node.exports) {
          if (/^[A-Z]/.test(exp.name)) moduleIndex.set(`ex:${exp.name}`, rel);
        }
      }
    }

    for (const [rel, node] of nodes) {
      const out = new Set();
      graph.imports.set(rel, out);
      const seamIds = new Set();
      graph.fileSeams.set(rel, seamIds);

      for (const seam of node.seams) {
        seamIds.add(seam.id);
        if (!graph.seamPeers.has(seam.id)) graph.seamPeers.set(seam.id, new Set());
        graph.seamPeers.get(seam.id).add(rel);
      }

      for (const imp of node.rawImports) {
        const target = resolveImportTarget(rel, imp.spec, fileSet, moduleIndex);
        if (!target || target === rel) continue;
        out.add(target);
        if (!graph.reverseImports.has(target)) graph.reverseImports.set(target, new Set());
        graph.reverseImports.get(target).add(rel);
        if (imp.isReexport) {
          if (!graph.reexports.has(rel)) graph.reexports.set(rel, []);
          graph.reexports.get(rel).push({ targetFile: target, symbols: imp.symbols, wildcard: imp.wildcard });
        }
      }
    }
  }

  relink();
  return graph;
}

/**
 * Compute all files that import `targetFile` directly or via up to `maxDepth` barrel re-exports,
 * along with the hop count.
 */
export function findReverseImporters(graph, targetFile, { maxDepth = 4 } = {}) {
  const norm = toPosix(targetFile);
  const visited = new Map(); // file -> hopCount
  const queue = [{ file: norm, depth: 0 }];
  while (queue.length > 0) {
    const { file, depth } = queue.shift();
    if (depth >= maxDepth) continue;
    const rev = graph.reverseImports.get(file);
    if (!rev) continue;
    for (const importer of rev) {
      if (importer === norm) continue;
      if (visited.has(importer)) continue;
      visited.set(importer, depth + 1);
      // Continue traversing through barrels and intermediate modules.
      queue.push({ file: importer, depth: depth + 1 });
    }
  }
  return visited;
}

/**
 * Compute N-hop reverse-dependency affected test cone for edited source files,
 * including both direct/transitive import dependents and zero-import seam peers.
 */
export function computeAffectedTestCone(graph, editedFiles, { maxDepth = 4 } = {}) {
  const editedSet = new Set([...editedFiles].map(toPosix));
  const affectedTests = new Map(); // testPath -> { reason, hops, via }

  for (const edited of editedSet) {
    const node = graph.nodes.get(edited);
    if (!node) continue;
    if (node.isTest) {
      affectedTests.set(edited, { reason: 'edited-test', hops: 0, via: edited });
      continue;
    }

    // 1. N-hop reverse import traversal
    const rev = findReverseImporters(graph, edited, { maxDepth });
    for (const [depFile, hops] of rev) {
      const depNode = graph.nodes.get(depFile);
      if (depNode?.isTest) {
        const prev = affectedTests.get(depFile);
        if (!prev || hops < prev.hops) {
          affectedTests.set(depFile, { reason: 'reverse-import', hops, via: edited });
        }
      }
    }

    // 2. Zero-import seam peers (HTTP routes, pub/sub topics, SQL tables)
    const seams = graph.fileSeams.get(edited) ?? new Set();
    for (const seamId of seams) {
      const peers = graph.seamPeers.get(seamId) ?? new Set();
      for (const peer of peers) {
        if (peer === edited) continue;
        const peerNode = graph.nodes.get(peer);
        if (peerNode?.isTest && !affectedTests.has(peer)) {
          affectedTests.set(peer, { reason: `seam:${seamId}`, hops: 1, via: edited });
        } else if (peerNode && !peerNode.isTest) {
          const peerRev = findReverseImporters(graph, peer, { maxDepth: 2 });
          for (const [tFile, hops] of peerRev) {
            if (graph.nodes.get(tFile)?.isTest && !affectedTests.has(tFile)) {
              affectedTests.set(tFile, { reason: `seam:${seamId}`, hops: hops + 1, via: peer });
            }
          }
        }
      }
    }

    // 3. Stem-matched sibling/tests directory test file
    const stem = basename(edited, extname(edited)).toLowerCase();
    for (const [candidate, cNode] of graph.nodes) {
      if (!cNode.isTest || affectedTests.has(candidate)) continue;
      const cBase = basename(candidate).toLowerCase();
      if (cBase.includes(stem) && stem.length >= 3) {
        affectedTests.set(candidate, { reason: 'stem-match', hops: 1, via: edited });
      }
    }
  }

  return [...affectedTests.entries()]
    .map(([path, info]) => ({ path, ...info }))
    .sort((a, b) => a.hops - b.hops || (a.path < b.path ? -1 : 1));
}

/**
 * Determine whether a line in `relPath` has been observed by the agent according to `readDirectory`.
 * Supports both Pi's `Map<path, { intervals: [[s, e], ...] }>` and plain arrays of `[start, end]`.
 */
export function isLineCoveredByReads(readDirectory, relPath, lineNo) {
  if (!readDirectory || typeof readDirectory.get !== 'function') return false;
  const norm = toPosix(relPath);
  const entry = readDirectory.get(norm) ?? readDirectory.get(`./${norm}`);
  if (!entry) return false;
  const intervals = Array.isArray(entry)
    ? entry
    : Array.isArray(entry.intervals)
      ? entry.intervals
      : Array.isArray(entry.ranges)
        ? entry.ranges
        : [];
  if (intervals.length === 0 && entry.full === true) return true;
  for (const seg of intervals) {
    const start = Array.isArray(seg) ? seg[0] : seg?.start;
    const end = Array.isArray(seg) ? seg[1] : seg?.end;
    if (Number.isFinite(start) && Number.isFinite(end) && lineNo >= start && lineNo <= end) {
      return true;
    }
  }
  return false;
}

/**
 * Find concrete call/reference sites in untouched non-test files for symbols exported by `editedFiles`
 * plus shared zero-import seam consumers.
 */
export function findCrossFileImpacts(graph, editedFiles, { changedSymbolsByFile = null, maxDepth = 3 } = {}) {
  const editedSet = new Set([...editedFiles].map(toPosix));
  const impacts = [];
  const seenKey = new Set();

  for (const edited of editedSet) {
    const node = graph.nodes.get(edited);
    if (!node || node.isTest) continue;

    const targetSymbols = changedSymbolsByFile?.get?.(edited)
      ? [...changedSymbolsByFile.get(edited)]
      : node.exports.map((e) => e.name);

    const rev = findReverseImporters(graph, edited, { maxDepth });
    for (const [callerFile, hops] of rev) {
      if (editedSet.has(callerFile)) continue;
      const callerNode = graph.nodes.get(callerFile);
      if (!callerNode || callerNode.isTest) continue;
      // Skip pure barrel files that only re-export.
      const isBarrel =
        callerNode.rawImports.length > 0 &&
        callerNode.rawImports.every((imp) => imp.isReexport) &&
        callerNode.exports.length === 0;
      if (isBarrel) continue;

      for (const sym of targetSymbols) {
        if (!sym || sym === 'default' || sym.length < 2) continue;
        const esc = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`\\b${esc}\\b`, 'g');
        for (const m of callerNode.content.matchAll(re)) {
          const line = lineNumberAt(callerNode.content, m.index);
          const text = getLineText(callerNode.lines, line);
          // Skip pure import / re-export declarations; surface actual usage/call sites (including `export function ...`).
          if (/^(?:import\b|export\s+(?:\*|\{[^}]*\})\s+from\b|from\s+[\w.]+\s+import\b|(?:pub\s+)?use\s+)/.test(text)) continue;
          const key = `${callerFile}:${line}:${sym}`;
          if (seenKey.has(key)) continue;
          seenKey.add(key);
          impacts.push({
            kind: 'symbol_caller',
            editedFile: edited,
            symbol: sym,
            file: callerFile,
            line,
            hops,
            excerpt: text,
          });
          break; // First call site per (callerFile, symbol) keeps output compact.
        }
      }
    }

    // Zero-import seam consumers (HTTP routes, pub/sub topics, SQL tables)
    for (const seam of node.seams) {
      const peers = graph.seamPeers.get(seam.id) ?? new Set();
      for (const peerFile of peers) {
        if (peerFile === edited || editedSet.has(peerFile)) continue;
        const peerNode = graph.nodes.get(peerFile);
        if (!peerNode || peerNode.isTest) continue;
        const peerSeam = peerNode.seams.find((s) => s.id === seam.id);
        if (!peerSeam) continue;
        const key = `${peerFile}:${peerSeam.line}:${seam.id}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        impacts.push({
          kind: `seam_${seam.kind}`,
          editedFile: edited,
          symbol: seam.key,
          file: peerFile,
          line: peerSeam.line,
          hops: 1,
          excerpt: getLineText(peerNode.lines, peerSeam.line),
        });
      }
    }
  }

  return impacts.sort((a, b) => a.hops - b.hops || (a.file < b.file ? -1 : a.line - b.line));
}

/**
 * Intersect structural cross-file impacts and affected tests with the agent's live trajectory
 * (`readDirectory` and `verifiedTestFiles`). Already-read callers and already-run tests drop to 0.
 */
export function intersectWithTrajectory(graph, {
  editedFiles = [],
  changedSymbolsByFile = null,
  readDirectory = null,
  verifiedTestFiles = null,
  maxDepth = 3,
} = {}) {
  const allImpacts = findCrossFileImpacts(graph, editedFiles, { changedSymbolsByFile, maxDepth });
  const unreadCallers = allImpacts.filter(
    (imp) => !isLineCoveredByReads(readDirectory, imp.file, imp.line),
  );

  const affectedTests = computeAffectedTestCone(graph, editedFiles, { maxDepth: maxDepth + 1 });
  const verified = verifiedTestFiles instanceof Set
    ? verifiedTestFiles
    : new Set(Array.isArray(verifiedTestFiles) ? verifiedTestFiles : []);
  const hasJsFull = verified.has('__FULL__');
  const hasPyFull = verified.has('__PYTHON_FULL__');

  const unrunAffectedTests = affectedTests.filter((t) => {
    const lang = languageForPath(t.path);
    if (lang === 'python' && hasPyFull) return false;
    if (lang === 'js' && hasJsFull) return false;
    if (verified.has(t.path)) return false;
    return true;
  });

  return {
    allImpacts,
    unreadCallers,
    affectedTests,
    unrunAffectedTests,
    suppressedReadCount: allImpacts.length - unreadCallers.length,
    suppressedVerifiedTestsCount: affectedTests.length - unrunAffectedTests.length,
  };
}

/**
 * Parse unified `git diff -U0` into Map<relPath, Set<addedOrModifiedLineNumber>>.
 */
export function parseChangedLinesFromGitDiff(diffText) {
  const map = new Map();
  let currentFile = null;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = toPosix(line.slice(6).trim());
      if (!map.has(currentFile)) map.set(currentFile, new Set());
      continue;
    }
    if (line.startsWith('@@ ') && currentFile) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      const set = map.get(currentFile);
      for (let i = 0; i < count; i += 1) set.add(start + i);
    }
  }
  return map;
}

export function captureChangedLinesFromGit(cwd, baseRef = 'HEAD') {
  const git = args => execFileSync('git', args, {
    cwd, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const changed = new Map();
  try {
    const diff = git(['diff', '--relative', '--no-ext-diff', '--no-textconv', '-U0', '--no-color', baseRef, '--']);
    for (const [file, lines] of parseChangedLinesFromGitDiff(diff)) changed.set(file, lines);
    // A new module is absent from git diff until staged.
    for (const file of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')) {
      if (!JS_EXTS.has(extname(file).toLowerCase()) || isTestFilePath(file)) continue;
      const path = resolveInsideCheckout(cwd, file, { literal: true });
      if (!path.ok || !lstatSync(path.absPath).isFile()) continue;
      const lines = readFileSync(path.absPath, 'utf8').split(/\r?\n/);
      changed.set(file, new Set(lines.map((_, index) => index + 1)));
    }
  } catch { /* No Git diff available. Never infer full coverage from an empty map. */ }
  return changed;
}

/**
 * Compute byte offsets of each 1-indexed line in `source`.
 */
function buildLineOffsetTable(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function isLikelyExecutableJsLine(rawLine) {
  const t = String(rawLine ?? '').trim();
  if (!t) return false;
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/')) return false;
  if (/^[{}\]);,]+$/.test(t)) return false;
  if (/^(?:import|export\s+type|interface|type)\b/.test(t)) return false;
  if (/^else\s*\{?$/.test(t)) return false;
  return true;
}

/**
 * Parse V8 coverage JSON files produced by `NODE_V8_COVERAGE` and intersect with `changedLinesByFile`
 * to find exact executable edited lines that received ZERO execution count (`count === 0`).
 */
export function extractUnexecutedDiffLinesFromV8Coverage(covDir, cwd, changedLinesByFile) {
  if (!covDir || !existsSync(covDir) || !changedLinesByFile || changedLinesByFile.size === 0) {
    return { executedFiles: new Set(), unexecuted: [] };
  }
  const absRoot = realpathSync.native(cwd);
  // Per file: Map<lineNo, maxCount>
  const lineHits = new Map();
  const executedFiles = new Set();

  let files;
  try {
    files = readdirSync(covDir).filter((f) => f.endsWith('.json'));
  } catch {
    return { executedFiles, unexecuted: [] };
  }

  for (const name of files) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(covDir, name), 'utf8'));
    } catch {
      continue;
    }
    for (const script of parsed?.result ?? []) {
      const url = String(script?.url ?? '');
      if (!url.startsWith('file://')) continue;
      let absFile;
      try {
        absFile = realpathSync.native(fileURLToPath(url));
      } catch {
        continue;
      }
      const rel = toPosix(relative(absRoot, absFile));
      if (!rel || rel.startsWith('..') || !changedLinesByFile.has(rel)) continue;
      if (isTestFilePath(rel)) continue;
      let src;
      try {
        src = readFileSync(absFile, 'utf8');
      } catch {
        continue;
      }
      executedFiles.add(rel);
      const starts = buildLineOffsetTable(src);
      const lineCount = starts.length;
      if (!lineHits.has(rel)) lineHits.set(rel, new Map());
      const hitMap = lineHits.get(rel);

      // Process nested V8 ranges in order (outermost to innermost so inner count=0 branches override outer count>0!).
      const allRanges = [];
      for (const fn of script.functions ?? []) {
        for (const r of fn.ranges ?? []) {
          allRanges.push(r);
        }
      }
      allRanges.sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));

      // Per-script line count array so inner zero-count ranges accurately shadow enclosing ranges.
      const scriptLineCount = new Int32Array(lineCount + 1).fill(-1);
      for (const r of allRanges) {
        // Binary search first line containing startOffset
        let lo = 0;
        let hi = lineCount - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (starts[mid] <= r.startOffset) lo = mid;
          else hi = mid - 1;
        }
        const startLine = lo + 1;
        let endLine = startLine;
        while (endLine < lineCount && starts[endLine] < r.endOffset) {
          endLine += 1;
        }
        // Only apply count=0 to lines whose trimmed executable content falls inside [startOffset, endOffset].
        for (let ln = startLine; ln <= endLine; ln += 1) {
          const lStart = starts[ln - 1];
          const lEnd = ln < lineCount ? starts[ln] : src.length;
          const overlapStart = Math.max(lStart, r.startOffset);
          const overlapEnd = Math.min(lEnd, r.endOffset);
          if (overlapEnd <= overlapStart) continue;
          const slice = src.slice(overlapStart, overlapEnd).trim();
          if (!slice || slice === '{' || slice === '}' || slice === ';') continue;
          scriptLineCount[ln] = r.count;
        }
      }

      for (let ln = 1; ln <= lineCount; ln += 1) {
        const c = scriptLineCount[ln];
        if (c < 0) continue;
        const prev = hitMap.get(ln);
        hitMap.set(ln, prev === undefined ? c : Math.max(prev, c));
      }
    }
  }

  let executableDiffLines = 0;
  const unexecuted = [];
  for (const [rel, changedSet] of changedLinesByFile) {
    if (isTestFilePath(rel) || !JS_EXTS.has(extname(rel).toLowerCase())) continue;
    const res = resolveInsideCheckout(cwd, rel);
    if (!res.ok || !existsSync(res.absPath)) continue;
    const src = readFileSync(res.absPath, 'utf8');
    const lines = src.split(/\r?\n/);
    const hitMap = lineHits.get(rel);
    const missed = [];
    for (const ln of [...changedSet].sort((a, b) => a - b)) {
      if (!isLikelyExecutableJsLine(lines[ln - 1])) continue;
      executableDiffLines += 1;
      if (!hitMap || (hitMap.get(ln) ?? 0) === 0) {
        missed.push({ line: ln, text: getLineText(lines, ln) });
      }
    }
    if (missed.length > 0) {
      unexecuted.push({
        file: rel,
        fileExecutedAtAll: executedFiles.has(rel),
        lines: missed.map((m) => m.line),
        excerpts: missed.slice(0, 6),
      });
    }
  }

  return { executedFiles, unexecuted, executableDiffLines };
}

/**
 * Run speculative shadow test execution + V8 diff-branch coverage for affected Node test files.
 * Strictly read-only on checkout files, abortable via `signal`, and keeps V8 coverage outside the checkout.
 */
export async function runShadowAffectedTests({
  cwd,
  affectedTests = [],
  changedLinesByFile = new Map(),
  signal = null,
  timeoutMs = DEFAULT_SHADOW_TIMEOUT_MS,
  maxTestFiles = 6,
} = {}) {
  const jsTests = affectedTests
    .map((t) => (typeof t === 'string' ? t : t.path))
    .filter((p) => /\.[cm]?js$/i.test(p) && existsSync(join(cwd, p)))
    .slice(0, maxTestFiles);

  if (jsTests.length === 0) {
    return { status: 'skipped', reason: 'no_runnable_affected_js_tests', ranTests: [], failedTests: [], unexecutedDiffLines: [], elapsedMs: 0 };
  }
  if (signal?.aborted) {
    return { status: 'aborted', reason: 'aborted_before_start', ranTests: [], failedTests: [], unexecutedDiffLines: [], elapsedMs: 0 };
  }

  const startMs = Date.now();
  const covDir = mkdtempSync(join(tmpdir(), 'modulator-bg-v8cov-'));
  const cleanEnv = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: covDir,
    TMPDIR: covDir,
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    NODE_NO_WARNINGS: '1',
    NODE_V8_COVERAGE: covDir,
  };

  let copy;
  try {
    copy = await copyProject({ root: cwd, scratchDir: covDir, signal: signal ?? new AbortController().signal, allowSnapshot: true });
    const tests = jsTests.map(path => resolveInsideCheckout(copy.path, path, { literal: true }));
    if (tests.some(test => !test.ok || !existsSync(test.absPath))) {
      return { status: 'skipped', reason: 'test_unavailable_in_copy', ranTests: [], failedTests: [], unexecutedDiffLines: [], elapsedMs: Date.now() - startMs };
    }
    let status = 'passed';
    const failedTests = [];
    let stdout = '';
    try {
      const res = await execFileAsync(process.execPath, ['--test', ...tests.map(test => test.absPath)], {
        cwd: copy.path,
        env: cleanEnv,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        signal: signal ?? undefined,
      });
      stdout = `${res.stdout ?? ''}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') {
        return {
          status: 'aborted',
          reason: 'cancelled_by_newer_edit',
          ranTests: jsTests,
          failedTests: [],
          unexecutedDiffLines: [],
          elapsedMs: Date.now() - startMs,
        };
      }
      status = 'failed';
      stdout = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim();
      const excerpt = stdout.split('\n').filter((l) => /not ok|AssertionError|Error:|✖|FAIL/i.test(l)).slice(0, 8).join('\n') || stdout.slice(0, 600);
      failedTests.push({ tests: jsTests, exitCode: typeof err?.code === 'number' ? err.code : 1, excerpt });
    }

    const cov = extractUnexecutedDiffLinesFromV8Coverage(covDir, copy.path, changedLinesByFile);
    return {
      status,
      ranTests: jsTests,
      failedTests,
      executableDiffLines: cov.executableDiffLines ?? 0,
      executedDiffFiles: [...cov.executedFiles],
      unexecutedDiffLines: cov.unexecuted,
      elapsedMs: Date.now() - startMs,
    };
  } finally {
    await copy?.remove();
    rmSync(covDir, { recursive: true, force: true });
  }
}

function computeWorktreeDiffSha(cwd, editedFiles) {
  const hash = createHash('sha256');
  const sorted = [...new Set([...editedFiles].map(toPosix))].sort();
  for (const rel of sorted) {
    hash.update(`file:${rel}\0`);
    const res = resolveInsideCheckout(cwd, rel);
    if (res.ok && existsSync(res.absPath)) {
      try {
        hash.update(readFileSync(res.absPath));
      } catch {
        hash.update('<unreadable>');
      }
    }
    hash.update('\0');
  }
  return `sha256:${hash.digest('hex')}`;
}

/**
 * Create a persistent background facts worker for a coding session.
 * Runs incremental graph updates + trajectory intersection + optional shadow verification
 * asynchronously while the LLM thinks, keyed strictly by `diffSha`.
 */
export function createBackgroundFactsWorker({
  cwd,
  scratchDir = null,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  shadowTests = true,
  shadowTimeoutMs = DEFAULT_SHADOW_TIMEOUT_MS,
  maxFiles = DEFAULT_MAX_FILES,
  onSnapshot = null,
} = {}) {
  // Pi supplies session-relative edits, reads and test paths.
  const root = realpathSync.native(cwd);
  const cacheDir = scratchDir && isPathOutsideCheckout(scratchDir, checkoutRoot(root))
    ? join(scratchDir, 'bg-facts-cache')
    : null;
  if (cacheDir) {
    try { mkdirSync(cacheDir, { recursive: true, mode: 0o700 }); } catch { /* best effort */ }
  }

  let graph = null;
  let latestSnapshot = null;
  const cacheByDiffSha = new Map();
  let disposed = false;
  const stats = {
    errors: 0,
    scheduled: 0,
    completed: 0,
    aborted: 0,
    cacheHits: 0,
    cacheMisses: 0,
    totalComputeMs: 0,
  };

  function ensureGraph() {
    if (!graph) {
      graph = buildWorkspaceProgramGraph(root, { maxFiles });
    }
    return graph;
  }

  function persistCache(diffSha, snapshot) {
    if (!cacheDir || !diffSha) return;
    try {
      const safeName = diffSha.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
      writeFileSync(join(cacheDir, `${safeName}.json`), JSON.stringify(snapshot), 'utf8');
    } catch {
      // Best-effort external cache for stateless hook adapters.
    }
  }

  function readPersistedCache(diffSha) {
    if (!cacheDir || !diffSha) return null;
    try {
      const safeName = diffSha.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
      const p = join(cacheDir, `${safeName}.json`);
      if (!existsSync(p)) return null;
      return JSON.parse(readFileSync(p, 'utf8'));
    } catch {
      return null;
    }
  }

  const job = createBackgroundJob(stats);

  async function computeSnapshot({
    diffSha,
    editedFiles,
    changedLinesByFile,
    changedSymbolsByFile,
    readDirectory,
    verifiedTestFiles,
    signal,
  }) {
    const startMs = Date.now();
    const g = ensureGraph();
    for (const rel of editedFiles) {
      const res = resolveInsideCheckout(root, rel);
      if (res.ok && existsSync(res.absPath)) {
        try {
          g.updateFile(rel, readFileSync(res.absPath, 'utf8'));
        } catch { /* ignore */ }
      }
    }
    if (signal?.aborted) return null;

    const traj = intersectWithTrajectory(g, {
      editedFiles,
      changedSymbolsByFile,
      readDirectory,
      verifiedTestFiles,
    });
    if (signal?.aborted) return null;

    let shadow = {
      status: 'skipped',
      reason: shadowTests ? 'no_edited_files' : 'shadow_disabled',
      ranTests: [],
      failedTests: [],
      unexecutedDiffLines: [],
      elapsedMs: 0,
    };

    if (shadowTests && editedFiles.length > 0) {
      const linesMap = changedLinesByFile ?? captureChangedLinesFromGit(root);
      shadow = await runShadowAffectedTests({
        cwd: root,
        affectedTests: traj.affectedTests,
        changedLinesByFile: linesMap,
        signal,
        timeoutMs: shadowTimeoutMs,
      });
    }
    if (signal?.aborted || shadow.status === 'aborted') return null;

    const elapsedMs = Date.now() - startMs;
    const snapshot = {
      diffSha,
      computedAtMs: Date.now(),
      elapsedMs,
      editedFiles: [...new Set(editedFiles.map(toPosix))].sort(),
      allImpacts: traj.allImpacts,
      unreadCallers: traj.unreadCallers,
      affectedTests: traj.affectedTests,
      unrunAffectedTests: traj.unrunAffectedTests,
      suppressedReadCount: traj.suppressedReadCount,
      suppressedVerifiedTestsCount: traj.suppressedVerifiedTestsCount,
      shadow,
    };
    stats.completed += 1;
    stats.totalComputeMs += elapsedMs;
    cacheByDiffSha.set(diffSha, snapshot);
    latestSnapshot = snapshot;
    persistCache(diffSha, snapshot);
    onSnapshot?.(snapshot);
    return snapshot;
  }

  function scheduleForEdit({
    editedFiles = [],
    diffSha = null,
    changedLinesByFile = null,
    changedSymbolsByFile = null,
    readDirectory = null,
    verifiedTestFiles = null,
  } = {}) {
    if (disposed || editedFiles.length === 0) return null;
    const key = diffSha || computeWorktreeDiffSha(root, editedFiles);
    if (cacheByDiffSha.has(key)) {
      job.cancel();
      return Promise.resolve(cacheByDiffSha.get(key));
    }
    if (!job.matches(key)) stats.scheduled += 1;
    return job.start(key, debounceMs, signal => computeSnapshot({
      diffSha: key, editedFiles: [...editedFiles], changedLinesByFile, changedSymbolsByFile,
      readDirectory, verifiedTestFiles, signal,
    }));
  }

  /**
   * Consume warm background results at `finish` (or `review`) time.
   * Re-filters unread callers & unrun tests against the latest trajectory state so
   * any reads or test runs performed AFTER the background job finished clear cleanly.
   */
  async function consumeAtFinish({
    editedFiles = [],
    diffSha = null,
    changedLinesByFile = null,
    readDirectory = null,
    verifiedTestFiles = null,
    waitMs = 3_000,
  } = {}) {
    if (disposed || editedFiles.length === 0) return null;
    const waitStart = Date.now();
    const key = diffSha || computeWorktreeDiffSha(root, editedFiles);

    let snap = cacheByDiffSha.get(key) ?? readPersistedCache(key);
    const cacheHit = Boolean(snap) || job.matches(key);
    if (snap) job.cancel();
    else snap = await job.finish(key, waitMs, signal => computeSnapshot({
      diffSha: key, editedFiles: [...editedFiles], changedLinesByFile, changedSymbolsByFile: null,
      readDirectory, verifiedTestFiles, signal,
    }));
    if (cacheHit && snap) stats.cacheHits += 1;
    else stats.cacheMisses += 1;
    if (!snap) return null;

    // Live re-filter against final readDirectory & verifiedTestFiles.
    const verified = verifiedTestFiles instanceof Set
      ? verifiedTestFiles
      : new Set(Array.isArray(verifiedTestFiles) ? verifiedTestFiles : []);
    const hasJsFull = verified.has('__FULL__');
    const hasPyFull = verified.has('__PYTHON_FULL__');

    const unreadCallers = (snap.allImpacts ?? snap.unreadCallers ?? []).filter(
      (imp) => !isLineCoveredByReads(readDirectory, imp.file, imp.line),
    );
    const unrunAffectedTests = (snap.affectedTests ?? snap.unrunAffectedTests ?? []).filter((t) => {
      const lang = languageForPath(t.path);
      if (lang === 'python' && hasPyFull) return false;
      if (lang === 'js' && hasJsFull) return false;
      return !verified.has(t.path);
    });

    return {
      ...snap,
      unreadCallers,
      unrunAffectedTests,
      suppressedReadCount: (snap.allImpacts?.length ?? 0) - unreadCallers.length,
      suppressedVerifiedTestsCount: (snap.affectedTests?.length ?? 0) - unrunAffectedTests.length,
      cacheHit,
      finishWaitMs: Date.now() - waitStart,
    };
  }

  function dispose() {
    disposed = true;
    job.cancel();
  }

  return {
    scheduleForEdit,
    consumeAtFinish,
    getLatestSnapshot: () => latestSnapshot,
    getStats: () => ({ ...stats }),
    getGraph: () => ensureGraph(),
    dispose,
  };
}

/**
 * Format compact, trajectory-filtered background facts for finish/review delivery.
 * Returns null (0 bytes) when there are zero unresolved unread callers, unrun tests,
 * shadow failures, or unexecuted edited lines.
 *
 * When `suppressCallersCoveredByShadowPass` is enabled (default true for finish holds),
 * unread callers are suppressed if the shadow affected-test run already PASSED with
 * zero unexecuted diff lines (eliminating unnecessary finish holds on already-green builds).
 */
export function formatBackgroundFactsPacket(snapshot, {
  includeUncoveredDiffLines = true,
  suppressCallersCoveredByShadowPass = true,
  maxCallers = 6,
  maxTests = 6,
  maxUncoveredFiles = 4,
} = {}) {
  if (!snapshot) return null;
  const sections = [];

  const shadowPassedCleanly =
    snapshot.shadow?.status === 'passed' &&
    (snapshot.shadow?.ranTests?.length ?? 0) > 0 &&
    snapshot.shadow.executableDiffLines > 0 &&
    (snapshot.shadow?.unexecutedDiffLines?.length ?? 0) === 0;

  if (snapshot.shadow?.status === 'failed' && snapshot.shadow.failedTests?.length > 0) {
    const failLines = snapshot.shadow.failedTests.map(
      (f) => `- Shadow run failed (${f.tests.join(', ')}, exit ${f.exitCode}):\n  ${f.excerpt.replace(/\n/g, '\n  ')}`,
    );
    sections.push(['Shadow affected-test failures (reproduced on current revision):', ...failLines].join('\n'));
  }

  const actionableCallers = suppressCallersCoveredByShadowPass && shadowPassedCleanly
    ? []
    : (snapshot.unreadCallers ?? []);

  if (actionableCallers.length > 0) {
    const callerLines = actionableCallers.slice(0, maxCallers).map(
      (c) => `- ${c.file}:${c.line} (${c.kind === 'symbol_caller' ? `calls ${c.symbol}` : c.kind + ' ' + c.symbol}, ${c.hops}-hop from ${c.editedFile}): ${c.excerpt}`,
    );
    sections.push(['Unread cross-file callers/seam consumers affected by your diff:', ...callerLines].join('\n'));
  }

  // If shadow verification already ran and passed all affected tests on this exact revision,
  // don't hold finish merely to make the agent re-run the identical passing tests.
  const ranShadowSet = new Set(snapshot.shadow?.status === 'passed' ? (snapshot.shadow.ranTests ?? []) : []);
  const actionableUnrunTests = (snapshot.unrunAffectedTests ?? []).filter((t) => !ranShadowSet.has(t.path));

  if (actionableUnrunTests.length > 0) {
    const testLines = actionableUnrunTests.slice(0, maxTests).map(
      (t) => `- ${t.path} (${t.reason}, ${t.hops}-hop via ${t.via})`,
    );
    sections.push(['Affected downstream test files not yet run after edits:', ...testLines].join('\n'));
  }

  if (includeUncoveredDiffLines && snapshot.shadow?.unexecutedDiffLines?.length > 0) {
    const covLines = snapshot.shadow.unexecutedDiffLines.slice(0, maxUncoveredFiles).map((entry) => {
      const sample = entry.excerpts.slice(0, 3).map((e) => `L${e.line}: ${e.text}`).join(' | ');
      return `- ${entry.file} (unexecuted edited lines: ${entry.lines.slice(0, 8).join(', ')}): ${sample}`;
    });
    sections.push(['Edited executable lines with 0% shadow test execution (check boundary/error paths):', ...covLines].join('\n'));
  }

  if (sections.length === 0) return null;
  return [
    `${BACKGROUND_FACTS_MARK} Trajectory-filtered facts for current diff (${snapshot.cacheHit ? 'warm background cache' : 'fresh'}, ${snapshot.finishWaitMs ?? snapshot.elapsedMs}ms):`,
    ...sections,
  ].join('\n\n');
}
