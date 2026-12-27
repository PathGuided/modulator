// Deterministic $0-LLM Turn-1 Lynch directory-district & Freeman static
// in-degree hub-centrality topology summary for multi-file repositories.

import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isTestFilePath } from '../habit-guards.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'dist', 'build', 'target',
  '.next', '.nuxt', '.cache', 'vendor', 'coverage', 'tmp', '.elixir_ls',
  '__pycache__', '.venv', 'venv',
]);
const SOURCE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.ex', '.py']);
const MAX_SCAN_FILES = 360;
const MAX_SCAN_BYTES = 160 * 1024;
const MAX_SCAN_DIRS = 400;
const MAX_NAMES_CHARS = 48; // Long names must not push other hubs past the byte limit.

// The match starts at the quote, which is rare, and looks behind for the statement that owns it.
// Line prefixes use [^\S\n]: \s would cross newlines and rescan every run of blank lines.
const RE_JS_REL_IMPORT =
  /['"](?=\.)(?<=(?:^[^\S\n]*import\s+(?:[^'"]+\sfrom\s+)?|^[^\S\n]*export\s+(?:\*|\{[^}]*\})\s+from\s+|\brequire\s*\(\s*)['"])(\.[^'"]+)['"]/gm;
const RE_JS_EXPORT_NAME =
  /^[^\S\n]*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
const RE_EX_DEFMODULE = /^[^\S\n]*defmodule\s+([A-Z][A-Za-z0-9_.]*)\s+do\b/m;
const RE_EX_ALIAS = /^[^\S\n]*(?:alias|import|use)\s+([A-Z][A-Za-z0-9_.]*)(?:\.\{([^}]+)\})?/gm;
const RE_EX_PUBLIC_DEF = /^[^\S\n]*def\s+([a-z_][a-z0-9_?!]*)\s*(?:\(|do)/gm;

function readSource(abs) {
  try {
    if (lstatSync(abs).size > MAX_SCAN_BYTES) return null;
    const text = readFileSync(abs, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

function readModuleLine(abs) {
  let fd;
  try {
    fd = openSync(abs, 'r');
    const head = Buffer.alloc(4096);
    const text = head.toString('utf8', 0, readSync(fd, head, 0, head.length, 0));
    return RE_EX_DEFMODULE.exec(text)?.[0] ?? '';
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Breadth-first, so the directory limit drops the deepest directories.
function listSources(cwd) {
  const paths = [];
  const dirs = [''];
  for (let next = 0; next < dirs.length && next < MAX_SCAN_DIRS; next++) {
    const relDir = dirs[next];
    const absDir = relDir ? join(cwd, relDir) : cwd;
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
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) dirs.push(rel);
      } else if (ent.isFile() && SOURCE_EXTS.has(extname(ent.name).toLowerCase())) {
        paths.push(rel);
      }
    }
  }
  return paths;
}

// Above the file cap, reads an even stride of the list, so each directory is sampled in proportion.
// Unread files stay import targets: '' for them, or the defmodule line that names an Elixir module.
function collectWorkspaceFiles(cwd) {
  const paths = listSources(cwd);
  const stride = Math.max(1, paths.length / MAX_SCAN_FILES);
  const files = new Map();
  let picked = 0;
  for (let i = 0; i < paths.length; i++) {
    const rel = paths[i];
    const abs = join(cwd, rel);
    let text = null;
    if (i === Math.floor(picked * stride)) {
      picked += 1;
      text = readSource(abs);
    }
    // Below the cap, a path with no text is unreadable, binary or oversized and stays out.
    if (text !== null) files.set(rel, text);
    else if (stride > 1) files.set(rel, rel.endsWith('.ex') ? readModuleLine(abs) : '');
  }
  return { files, sampled: stride > 1 };
}

function exportedNames(path, src) {
  let re = null;
  if (path.endsWith('.ex')) re = RE_EX_PUBLIC_DEF;
  else if (/\.(?:mjs|js|cjs|ts|tsx|jsx)$/.test(path)) re = RE_JS_EXPORT_NAME;
  const names = new Set();
  if (re) {
    for (const match of src.matchAll(re)) {
      if ([...names, match[1]].join(', ').length > MAX_NAMES_CHARS) break;
      names.add(match[1]);
      if (names.size >= 3) break;
    }
  }
  return [...names];
}

function resolveRelativeJs(fromFile, spec, fileSet) {
  const base = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
  const parts = [];
  for (const seg of `${base}/${spec}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const stem = parts.join('/');
  const candidates = [
    stem,
    stem.replace(/\.js$/, '.ts'),
    stem.replace(/\.mjs$/, '.mts'),
    `${stem}.mjs`, `${stem}.js`, `${stem}.ts`, `${stem}.tsx`, `${stem}.cjs`,
    `${stem}/index.mjs`, `${stem}/index.js`, `${stem}/index.ts`,
  ];
  return candidates.find((c) => fileSet.has(c)) ?? null;
}

export function buildHubTopologySummary(cwd, { maxBytes = 420 } = {}) {
  if (!cwd || maxBytes < 64) return '';
  const { files, sampled } = collectWorkspaceFiles(cwd);
  if (files.size < 4) return '';

  const allPaths = [...files.keys()].sort();
  const nonTestPaths = allPaths.filter((p) => !isTestFilePath(p));
  if (nonTestPaths.length < 3) return '';

  const districtCounts = new Map();
  for (const p of nonTestPaths) {
    if (!p.includes('/')) continue;
    const segs = p.split('/');
    const d = segs.length >= 3 ? `${segs[0]}/${segs[1]}` : segs[0];
    districtCounts.set(d, (districtCounts.get(d) ?? 0) + 1);
  }
  const districts = [...districtCounts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 6)
    .map(([d, c]) => `${d}(${c})`);

  const fileSet = new Set(allPaths);
  const inDegree = new Map(nonTestPaths.map((p) => [p, 0]));
  const elixirModToPath = new Map();

  for (const p of nonTestPaths) {
    if (!p.endsWith('.ex')) continue;
    const m = RE_EX_DEFMODULE.exec(files.get(p) ?? '');
    if (m) elixirModToPath.set(m[1], p);
  }

  for (const p of allPaths) {
    const src = files.get(p) ?? '';
    const seen = new Set();
    if (p.endsWith('.ex')) {
      for (const am of src.matchAll(RE_EX_ALIAS)) {
        const prefix = am[1];
        const mods = am[2]
          ? am[2].split(',').map((s) => `${prefix}.${s.trim()}`)
          : [prefix];
        for (const mod of mods) {
          const target = elixirModToPath.get(mod);
          if (target && target !== p && !seen.has(target)) {
            seen.add(target);
            inDegree.set(target, (inDegree.get(target) ?? 0) + 1);
          }
        }
      }
    } else if (/\.(?:mjs|js|cjs|ts|tsx|jsx)$/.test(p)) {
      for (const im of src.matchAll(RE_JS_REL_IMPORT)) {
        const target = resolveRelativeJs(p, im[1], fileSet);
        if (target && target !== p && inDegree.has(target) && !seen.has(target)) {
          seen.add(target);
          inDegree.set(target, (inDegree.get(target) ?? 0) + 1);
        }
      }
    }
  }

  const hubs = nonTestPaths
    .map((p) => ({ path: p, deg: inDegree.get(p) ?? 0 }))
    .filter((h) => h.deg >= 2)
    .sort((a, b) => b.deg - a.deg || (a.path < b.path ? -1 : 1))
    .slice(0, 4);

  if (hubs.length === 0 && districts.length === 0) return '';

  const lines = ['Repository hub topology:'];
  if (districts.length > 0) lines.push(`districts: ${districts.join(', ')}`);
  if (hubs.length > 0) {
    lines.push('hubs:');
    for (const h of hubs) {
      // Read again: the hub may be one the sample left unread.
      const names = exportedNames(h.path, readSource(join(cwd, h.path)) ?? '');
      const symText = names.length ? ` [${names.join(', ')}]` : '';
      // A sample misses importers, so its count is only a lower bound.
      lines.push(`- ${h.path} (in${sampled ? '>=' : '='}${h.deg})${symText}`);
    }
  }

  const out = [];
  let used = 0;
  for (const ln of lines) {
    const add = Buffer.byteLength(ln) + (out.length ? 1 : 0);
    if (used + add > maxBytes) break;
    out.push(ln);
    used += add;
  }
  return out.length >= 2 ? out.join('\n') : '';
}
