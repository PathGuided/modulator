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
const SOURCE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.ex', '.py',
  '.go', '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh', '.hxx',
]);
const MAX_SCAN_FILES = 360;
const MAX_SCAN_BYTES = 160 * 1024;
// C and Go imports sit at the top, so a larger file of theirs still counts them from its head.
const RE_HEAD_ONLY = /\.(?:go|c|h|cc|cpp|cxx|hpp|hh|hxx)$/i;
const MAX_HEAD_BYTES = 16 * 1024;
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
// Comments and strings, removed first so that import lines in a docstring do not count.
export const RE_PY_NOT_CODE = /#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
const RE_PY_IMPORT =
  /(?:^|[;:])[^\S\n]*(?:from[^\S\n]+(\.*)([\w.]*)[^\S\n]*\bimport\b[^\S\n]*(\([^)]*\)|[^\n;]+)|import[^\S\n]+([^\n;]+))/gm;
const RE_PY_PUBLIC_DEF = /^(?:(?:async[^\S\n]+)?def|class)[^\S\n]+([A-Za-z]\w*)/gm;
// Imports come before all declarations, so every string up to the first one is an import path.
const RE_GO_HEADER = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"([^"\n]*)"|`([^`]*)`|\b(?:func|type|var|const)\b/g;
const RE_GO_EXPORT_NAME = /^(?:func|type)[^\S\n]+([A-Z]\w*)/gm;
const RE_GO_MODULE = /^[^\S\n]*module[^\S\n]+"?([^\s"]+)/m;
// Comments and strings are matched so that an include or a comment opener inside one is skipped.
const RE_C_INCLUDE =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|^[^\S\n]*#[^\S\n]*include[^\S\n]*(?:"([^"\n]+)"|<([^>\n]+)>)|"(?:\\.|[^"\\\n])*"/gm;

function readHead(abs, bytes) {
  let fd;
  try {
    fd = openSync(abs, 'r');
    const head = Buffer.alloc(bytes);
    return head.toString('utf8', 0, readSync(fd, head, 0, head.length, 0));
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readSource(abs) {
  try {
    const large = lstatSync(abs).size > MAX_SCAN_BYTES;
    if (large && !RE_HEAD_ONLY.test(abs)) return null;
    const text = large ? readHead(abs, MAX_HEAD_BYTES) : readFileSync(abs, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

const readModuleLine = (abs) => RE_EX_DEFMODULE.exec(readHead(abs, 4096))?.[0] ?? '';

// Breadth-first, so the directory limit drops the deepest directories.
export function listSources(cwd) {
  const paths = [];
  const goMods = [];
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
      } else if (ent.isFile() && ent.name === 'go.mod') {
        goMods.push(rel);
      }
    }
  }
  return { paths, goMods };
}

// Above the file cap, reads an even stride of the list, so each directory is sampled in proportion.
// Unread files stay import targets: '' for them, or the defmodule line that names an Elixir module.
function collectWorkspaceFiles(cwd) {
  const { paths, goMods } = listSources(cwd);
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
    // Below the cap, a path that gave no text (unreadable, binary or too large) stays out.
    if (text !== null) files.set(rel, text);
    else if (stride > 1) files.set(rel, rel.endsWith('.ex') ? readModuleLine(abs) : '');
  }
  return { files, goMods, sampled: stride > 1 };
}

const dirOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function joinPath(base, spec) {
  const parts = [];
  for (const seg of `${base}/${spec}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

const pythonCode = (src) => src.replace(RE_PY_NOT_CODE, ' ').replace(/\\\r?\n/g, ' ');

function exportedNames(cwd, paths) {
  const names = new Set();
  for (const path of paths) {
    let src = readSource(join(cwd, path)) ?? '';
    let re = null;
    if (path.endsWith('.ex')) re = RE_EX_PUBLIC_DEF;
    else if (path.endsWith('.go')) re = RE_GO_EXPORT_NAME;
    else if (path.endsWith('.py')) {
      re = RE_PY_PUBLIC_DEF;
      src = pythonCode(src);
    } else if (/\.(?:mjs|js|cjs|mts|cts|ts|tsx|jsx)$/.test(path)) re = RE_JS_EXPORT_NAME;
    if (!re) continue;
    for (const match of src.matchAll(re)) {
      if ([...names, match[1]].join(', ').length > MAX_NAMES_CHARS) return [...names];
      names.add(match[1]);
      if (names.size >= 3) return [...names];
    }
  }
  return [...names];
}

function resolveRelativeJs(fromFile, spec, fileSet) {
  const stem = joinPath(dirOf(fromFile), spec);
  const candidates = [
    stem,
    stem.replace(/\.js$/, '.ts'),
    stem.replace(/\.mjs$/, '.mts'),
    stem.replace(/\.cjs$/, '.cts'),
    `${stem}.mjs`, `${stem}.js`, `${stem}.ts`, `${stem}.tsx`, `${stem}.cjs`,
    `${stem}/index.mjs`, `${stem}/index.js`, `${stem}/index.ts`,
  ];
  return candidates.find((c) => fileSet.has(c)) ?? null;
}

// Each language turns one file's text into the files, or Go package directories, that it imports.
// A target may repeat or not exist; the caller counts each known target once per importer.
function jsImports(path, src, { fileSet }) {
  return Array.from(src.matchAll(RE_JS_REL_IMPORT), (im) => resolveRelativeJs(path, im[1], fileSet));
}

function elixirImports(path, src, { elixirModules }) {
  const targets = [];
  for (const [, prefix, group] of src.matchAll(RE_EX_ALIAS)) {
    const mods = group ? group.split(',').map((s) => `${prefix}.${s.trim()}`) : [prefix];
    for (const mod of mods) targets.push(elixirModules.get(mod));
  }
  return targets;
}

function pythonModule(stem, fileSet) {
  if (stem && fileSet.has(`${stem}.py`)) return `${stem}.py`;
  const init = joinPath(stem, '__init__.py');
  return fileSet.has(init) ? init : null;
}

// `onName(local, file, name)` reports bindings. A null file marks an unresolved import,
// and a null name marks a binding to the module itself.
export function pythonImports(path, src, { fileSet }, onName) {
  const targets = [];
  if (!src.includes('import')) return targets;
  // An absolute name can start at any directory above the importer, nearest first, or at src/.
  const dirs = dirOf(path).split('/').filter(Boolean);
  // A directory inside a package is not a start: `import logging` there is the standard library.
  const roots = dirs.map((_, i) => dirs.slice(0, dirs.length - i).join('/'))
    .filter((dir) => !fileSet.has(`${dir}/__init__.py`));
  roots.push('', 'src');
  // [name, 'as', alias] for each listed item.
  const listed = (text) => text.replace(/[()]/g, ' ').split(',').map((s) => s.trim().split(/\s+/)).filter(([name]) => name);
  for (const [, dots, from = '', names, plain] of pythonCode(src).matchAll(RE_PY_IMPORT)) {
    if (plain !== undefined) {
      for (const [name, , alias] of listed(plain)) {
        let target = null;
        for (const root of roots) {
          target = pythonModule(joinPath(root, name.replaceAll('.', '/')), fileSet);
          if (target) break;
        }
        if (target) targets.push(target);
        onName?.(alias ?? name, target, null);
      }
      continue;
    }
    if (dots.length > dirs.length + 1) continue;
    const bases = dots ? [dirs.slice(0, dirs.length - dots.length + 1).join('/')] : roots;
    const items = listed(names);
    let found;
    for (const base of bases) {
      const mod = joinPath(base, from.replaceAll('.', '/'));
      // A listed name is a submodule if there is one, and otherwise comes from the module itself.
      const candidates = items.map(([name, , alias]) => {
        const submodule = name !== '*' && pythonModule(joinPath(mod, name), fileSet);
        return { name, alias, submodule, file: submodule || pythonModule(mod, fileSet) };
      });
      if (!candidates.some(({ file }) => file)) continue;
      found = candidates;
      break;
    }
    if (found) {
      for (const { name, alias, submodule, file } of found) {
        if (file) targets.push(file);
        onName?.(alias ?? name, file, submodule ? null : name);
      }
    } else if (onName) {
      for (const [name, , alias] of items) onName(alias ?? name, null, name);
    }
  }
  return targets;
}

// `onImport(directory, index)` reports where each local import path starts.
export function goImports(path, src, { goModules }, onImport) {
  const targets = [];
  for (const { 0: token, 1: quoted, 2: raw, index } of src.matchAll(RE_GO_HEADER)) {
    const spec = quoted ?? raw;
    if (spec === undefined) {
      if (token.startsWith('/')) continue;
      break;
    }
    const mod = goModules.find((m) => spec === m.name || spec.startsWith(`${m.name}/`));
    if (!mod) continue;
    const dir = joinPath(mod.dir, spec.slice(mod.name.length));
    targets.push(dir);
    onImport?.(dir, index);
  }
  return targets;
}

function cImports(path, src, { fileSet, byName }) {
  const targets = [];
  if (!src.includes('include')) return targets;
  for (const [, quoted, angled] of src.matchAll(RE_C_INCLUDE)) {
    const spec = quoted ?? angled;
    if (spec === undefined) continue;
    if (quoted) {
      const near = joinPath(dirOf(path), quoted);
      if (fileSet.has(near)) {
        targets.push(near);
        continue;
      }
    } else if (!angled.includes('/')) continue; // <stdio.h> names a system header.
    const matches = (byName.get(spec.slice(spec.lastIndexOf('/') + 1)) ?? [])
      .filter((p) => p === spec || p.endsWith(`/${spec}`));
    if (matches.length === 1) targets.push(matches[0]);
  }
  return targets;
}

function importsFor(path) {
  if (path.endsWith('.ex')) return elixirImports;
  if (path.endsWith('.py')) return pythonImports;
  if (path.endsWith('.go')) return goImports;
  if (/\.(?:c|h|cc|cpp|cxx|hpp|hh|hxx)$/i.test(path)) return cImports;
  if (/\.(?:mjs|js|cjs|mts|cts|ts|tsx|jsx)$/.test(path)) return jsImports;
  return null;
}

/** The local Go modules, longest name first so that a nested module wins. */
export function goModuleList(cwd, goMods) {
  return goMods
    .map((p) => ({ dir: dirOf(p), name: RE_GO_MODULE.exec(readSource(join(cwd, p)) ?? '')?.[1] }))
    .filter((m) => m.name)
    .sort((a, b) => b.name.length - a.name.length);
}

export function buildHubTopologySummary(cwd, { maxBytes = 420 } = {}) {
  if (!cwd || maxBytes < 64) return '';
  const { files, goMods, sampled } = collectWorkspaceFiles(cwd);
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
  const elixirModules = new Map();

  for (const p of nonTestPaths) {
    if (!p.endsWith('.ex')) continue;
    const m = RE_EX_DEFMODULE.exec(files.get(p) ?? '');
    if (m) elixirModules.set(m[1], p);
  }

  // Go imports name a package, so its directory is counted and printed instead of a file.
  const goPackages = new Map();
  for (const p of nonTestPaths) {
    if (!p.endsWith('.go')) continue;
    const dir = dirOf(p);
    if (!goPackages.has(dir)) goPackages.set(dir, []);
    goPackages.get(dir).push(p);
  }
  for (const dir of goPackages.keys()) inDegree.set(dir, 0);
  const goModules = goModuleList(cwd, goMods);

  const byName = new Map();
  for (const p of allPaths) {
    const name = p.slice(p.lastIndexOf('/') + 1);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(p);
  }

  const index = { fileSet, byName, elixirModules, goModules };
  for (const p of allPaths) {
    const targets = importsFor(p)?.(p, files.get(p) ?? '', index);
    for (const target of new Set(targets)) {
      if (target !== p && inDegree.has(target)) inDegree.set(target, inDegree.get(target) + 1);
    }
  }

  const hubs = [...inDegree]
    .map(([path, deg]) => ({ path, deg }))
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
      const names = exportedNames(cwd, goPackages.get(h.path) ?? [h.path]);
      const symText = names.length ? ` [${names.join(', ')}]` : '';
      // A sample misses importers, so its count is only a lower bound.
      lines.push(`- ${h.path || '.'} (in${sampled ? '>=' : '='}${h.deg})${symText}`);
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
