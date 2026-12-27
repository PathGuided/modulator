// The 55- and 95-line controls use the same extractor from Modulator
// 6dea6cc6ffe3dbaebe0436a27e7391d104954442, immediately before #686.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import { isTestFilePath } from '../../../src/habit-guards.mjs';

const CONE_MAX_LINES = 55;
const CONE_MAX_FILES = 400;
const CONE_MAX_FILE_BYTES = 256 * 1024;
const CONE_SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.next', '.nuxt', '.cache', '.turbo', '.venv', 'venv',
  'node_modules', '_build', 'deps', 'dist', 'build', 'target', 'coverage', 'vendor', '__pycache__',
]);
const RE_CONE_SOURCE = /\.(?:[cm]?[jt]sx?|exs?|py|go|rs)$/i;
const CONE_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'return', 'throw', 'try', 'catch',
  'const', 'let', 'var', 'function', 'class', 'new', 'typeof', 'instanceof', 'require', 'module', 'exports',
]);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CONE_FALLBACK_MAX_VISITS = 800;

function collectConeFiles(cwd, { rank = null, maxVisits = Infinity } = {}) {
  const root = resolve(cwd);
  const files = [];
  const queue = [root];
  let visits = 0;
  while (queue.length > 0 && files.length < CONE_MAX_FILES) {
    if (rank) {
      if (visits >= maxVisits) break;
      queue.sort((a, b) => rank(relative(root, b).split(sep)) - rank(relative(root, a).split(sep)));
    }
    visits += 1;
    const dir = queue.shift();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subdirs = [];
    for (const entry of entries) {
      if (files.length >= CONE_MAX_FILES) break;
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!CONE_SKIP_DIRS.has(entry.name)) subdirs.push(full);
      } else if (entry.isFile() && RE_CONE_SOURCE.test(entry.name)) {
        const rel = relative(root, full).split(sep).join('/');
        if (isTestFilePath(rel)) continue;
        try {
          if (lstatSync(full).size <= CONE_MAX_FILE_BYTES) files.push({ rel, full });
        } catch {
          // skip unreadable
        }
      }
    }
    queue.push(...subdirs);
  }
  return files;
}

function changedSourcePathsFromDiff(diff) {
  const paths = new Set();
  for (const m of String(diff ?? '').matchAll(/^diff --git a\/(.+?) b\/(.+?)$/gm)) {
    const candidate = m[2].replace(/^"|"$/g, '');
    if (RE_CONE_SOURCE.test(candidate) && !isTestFilePath(candidate)) {
      paths.add(candidate);
    }
  }
  return [...paths].sort();
}

/**
 * Extract a bounded, deterministic 1-hop interface slice (`<= maxLines`) for a
 * tool-less second look: untouched workspace callers of modified exports and
 * signatures/returns of untouched local dependencies imported by modified files.
 */
export function extractInterfaceCone(cwd, diff, { maxLines = CONE_MAX_LINES } = {}) {
  if (!cwd || typeof diff !== 'string' || !diff.trim() || maxLines <= 0) return '';
  const changedPaths = changedSourcePathsFromDiff(diff);
  if (!changedPaths.length) return '';

  let allFiles = collectConeFiles(cwd);
  if (
    changedPaths.length === 1 &&
    allFiles.length === CONE_MAX_FILES &&
    !allFiles.some((f) => f.rel === changedPaths[0])
  ) {
    const dirs = changedPaths[0].split('/').slice(0, -1);
    const rank = (parts) => {
      let n = 0;
      while (n < dirs.length && parts[n] === dirs[n]) n += 1;
      return n;
    };
    const nearby = collectConeFiles(cwd, { rank, maxVisits: CONE_FALLBACK_MAX_VISITS });
    if (nearby.some((f) => f.rel === changedPaths[0])) {
      allFiles = nearby;
    }
  }
  const fileMap = new Map();
  for (const { rel, full } of allFiles) {
    try {
      fileMap.set(rel, readFileSync(full, 'utf8'));
    } catch {
      // skip unreadable
    }
  }

  const changedSet = new Set(changedPaths);
  const exportedSymbols = new Set();
  const importedFiles = new Set();

  for (const rel of changedPaths) {
    const src = fileMap.get(rel);
    if (!src) continue;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const ext = extname(rel).toLowerCase();

    if (/\.[cm]?[jt]sx?$/.test(ext)) {
      for (const m of src.matchAll(/module\.exports\s*=\s*\{([^}]+)\}/g)) {
        for (const tok of m[1].split(',')) {
          const sym = tok.split(':')[0].trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(sym) && !CONE_KEYWORDS.has(sym)) exportedSymbols.add(sym);
        }
      }
      for (const m of src.matchAll(/exports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
        if (!CONE_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
      }
      for (const m of src.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm)) {
        if (!CONE_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
      }
      for (const m of src.matchAll(/(?:require\(\s*|from\s+)['"](\.[^'"]+)['"]/g)) {
        const cand = posix.normalize(dir ? `${dir}/${m[1]}` : m[1]);
        const probes = [cand, `${cand}.js`, `${cand}.mjs`, `${cand}.cjs`, `${cand}.ts`, `${cand}.tsx`, `${cand}/index.js`, `${cand}/index.mjs`, `${cand}/index.ts`];
        const hit = probes.find((p) => fileMap.has(p));
        if (hit) importedFiles.add(hit);
      }
    } else if (ext === '.ex') {
      for (const m of src.matchAll(/^\s*def\s+([a-z_][A-Za-z0-9_?!]*)\s*(?:\(|do\b|,)/gm)) {
        if (m[1].length >= 3) exportedSymbols.add(m[1]);
      }
    } else if (ext === '.py') {
      for (const m of src.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/gm)) {
        if (m[1].length >= 3) exportedSymbols.add(m[1]);
      }
    } else if (ext === '.go') {
      for (const m of src.matchAll(/^func\s+(?:\([^)]*\)\s*)?([A-Z][A-Za-z0-9_]*)\s*\(/gm)) {
        exportedSymbols.add(m[1]);
      }
    } else if (ext === '.rs') {
      for (const m of src.matchAll(/^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm)) {
        if (m[1].length >= 3) exportedSymbols.add(m[1]);
      }
    }
  }

  const outLines = [];
  const symPatterns = [...exportedSymbols].slice(0, 30).map((sym) => new RegExp(`\\b${escapeRegExp(sym)}\\b`));

  // 1. Untouched sibling callers/consumers referencing modified exports
  if (symPatterns.length > 0) {
    for (const [rel, src] of fileMap.entries()) {
      if (changedSet.has(rel) || outLines.length >= maxLines) continue;
      const lines = src.split(/\r?\n/);
      const hitIndices = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (symPatterns.some((rx) => rx.test(lines[i]))) hitIndices.push(i);
      }
      if (!hitIndices.length) continue;
      const snippetSet = new Set();
      for (const idx of hitIndices) {
        for (let k = Math.max(0, idx - 1); k <= Math.min(lines.length - 1, idx + 4); k += 1) snippetSet.add(k);
      }
      const ordered = [...snippetSet].sort((a, b) => a - b).slice(0, 14);
      outLines.push(`// Untouched workspace caller/consumer: ${rel}`);
      for (const k of ordered) outLines.push(`  L${k + 1}: ${lines[k].slice(0, 140)}`);
    }
  }

  // 2. Untouched imported dependency headers & returns
  for (const depPath of [...importedFiles].sort()) {
    if (changedSet.has(depPath) || outLines.length >= maxLines) continue;
    const depLines = (fileMap.get(depPath) || '').split(/\r?\n/);
    const sigLines = [];
    for (let i = 0; i < depLines.length; i += 1) {
      const t = depLines[i].trim();
      if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+|^(?:export\s+)?class\s+|^return\s+|^module\.exports\s*=/.test(t)) {
        sigLines.push(`  L${i + 1}: ${t.slice(0, 140)}`);
      }
    }
    if (sigLines.length) {
      outLines.push(`// Untouched imported dependency: ${depPath}`);
      outLines.push(...sigLines.slice(0, 6));
    }
  }

const CONE_CALL_HEADER = '// Untouched workspace caller/consumer: ';
const CONE_DEP_HEADER = '// Untouched imported dependency: ';
const RE_CONE_CALL_EXPR = /\b([A-Za-z_$][\w$]*)\s*\(/g;

function importedProducerBindings(text, relPath, changedSet, symbols) {
  const names = new Map();
  const symSet = new Set(symbols);
  for (const m of text.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
    const base = posix.normalize(posix.join(posix.dirname(relPath), m[2]));
    const candidates = [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.ts`, `${base}.tsx`, `${base}/index.js`, `${base}/index.mjs`, `${base}/index.ts`];
    const producer = candidates.find((c) => changedSet.has(c));
    if (!producer) continue;
    for (const item of m[1].split(',')) {
      const [orig, local = orig] = item.trim().split(/\s+as\s+/).map((s) => s.trim());
      if (orig && symSet.has(orig)) names.set(local, producer);
    }
  }
  return names;
}

function rotateProducerCallSites(stockText, fileMap, changedSet, symbols, maxLines) {
  const queues = new Map();
  for (const [rel, text] of fileMap.entries()) {
    if (changedSet.has(rel)) continue;
    const bindings = importedProducerBindings(text, rel, changedSet, symbols);
    if (bindings.size === 0) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const shown = lines[i].slice(0, 140);
      for (const [, name] of shown.matchAll(RE_CONE_CALL_EXPR)) {
        const producer = bindings.get(name);
        if (!producer) continue;
        if (!queues.has(producer)) queues.set(producer, []);
        const list = queues.get(producer);
        if (list.length >= 128) break;
        list.push({
          title: `${CONE_CALL_HEADER}${rel}`,
          site: `  L${i + 1}: ${shown}`,
          next: i + 1 < lines.length ? `  L${i + 2}: ${lines[i + 1].slice(0, 140)}` : null,
        });
        break;
      }
    }
  }
  if (queues.size < 2) return stockText;

  const original = new Map();
  let title;
  for (const line of stockText.split('\n')) {
    if (line.startsWith('// ')) {
      title = line;
      original.set(title, new Set());
    } else if (title) {
      original.get(title).add(line);
    }
  }

  const kept = new Map();
  let count = 0;
  const add = (key, line = null) => {
    if (!kept.has(key)) {
      kept.set(key, new Set());
      count += 1;
    }
    if (line && !kept.get(key).has(line)) {
      kept.get(key).add(line);
      count += 1;
    }
  };

  for (const [key, lines] of original.entries()) {
    if (key.startsWith(CONE_DEP_HEADER)) add(key);
    for (const line of lines) {
      if (key.startsWith(CONE_DEP_HEADER) || /[\w$]\s*\(/.test(line)) add(key, line);
    }
  }

  const reserved = count;
  const limit = Math.min(maxLines, reserved + 18);
  for (let i = 0; ; i += 1) {
    let emitted = false;
    for (const list of queues.values()) {
      const item = list[i];
      if (!item) continue;
      emitted = true;
      if (kept.get(item.title)?.has(item.site)) continue;
      const cost =
        Number(!kept.has(item.title)) +
        1 +
        Number(Boolean(item.next && !kept.get(item.title)?.has(item.next)));
      if (count + cost > limit) continue;
      add(item.title, item.site);
      add(item.title, item.next);
    }
    if (!emitted) break;
  }

  if (count === reserved) return stockText;

  for (const [key, lines] of original.entries()) {
    for (const line of lines) {
      if (count + 1 + Number(!kept.has(key)) <= maxLines) add(key, line);
    }
  }

  const lineNum = (s) => Number(/^  L(\d+):/.exec(s)?.[1] ?? 0);
  return [...kept.entries()]
    .flatMap(([k, lines]) => [k, ...[...lines].sort((a, b) => lineNum(a) - lineNum(b))])
    .slice(0, maxLines)
    .join('\n');
}

  const rawCone = outLines.slice(0, maxLines).join('\n');
  if (outLines.length >= maxLines && changedSet.size >= 2) {
    return rotateProducerCallSites(rawCone, fileMap, changedSet, [...exportedSymbols].slice(0, 30), maxLines);
  }
  return rawCone;
}

/** Headings a second look may choose from: numbered ones when the spec has at least three. */
