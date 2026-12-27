// Deterministic $0-LLM (<20ms) Turn-1 Lynch directory-district & Freeman static
// in-degree hub-centrality topology summary for multi-file repositories.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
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

const RE_JS_REL_IMPORT =
  /(?:^\s*import\s+(?:[^'"]+?\s+from\s+)?|^\s*export\s+(?:\*|\{[^}]*\})\s+from\s+|\brequire\s*\(\s*)['"](\.[^'"]+)['"]/gm;
const RE_JS_EXPORT_NAME =
  /^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
const RE_EX_DEFMODULE = /^\s*defmodule\s+([A-Z][A-Za-z0-9_.]*)\s+do\b/m;
const RE_EX_ALIAS = /^\s*(?:alias|import|use)\s+([A-Z][A-Za-z0-9_.]*)(?:\.\{([^}]+)\})?/gm;
const RE_EX_PUBLIC_DEF = /^\s*def\s+([a-z_][a-z0-9_?!]*)\s*(?:\(|do)/gm;

function collectWorkspaceFiles(cwd) {
  const files = new Map();
  const stack = [''];
  while (stack.length > 0 && files.size < MAX_SCAN_FILES) {
    const relDir = stack.pop();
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
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
        continue;
      }
      if (!ent.isFile() || !SOURCE_EXTS.has(extname(ent.name).toLowerCase())) continue;
      const abs = join(cwd, rel);
      try {
        const st = lstatSync(abs);
        if (st.size > MAX_SCAN_BYTES) continue;
        const text = readFileSync(abs, 'utf8');
        if (!text.includes('\u0000')) files.set(rel, text);
      } catch {
        continue;
      }
      if (files.size >= MAX_SCAN_FILES) break;
    }
  }
  return files;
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
  const files = collectWorkspaceFiles(cwd);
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
  const exportsByFile = new Map();
  const elixirModToPath = new Map();

  for (const p of nonTestPaths) {
    const src = files.get(p) ?? '';
    if (p.endsWith('.ex')) {
      const m = RE_EX_DEFMODULE.exec(src);
      if (m) elixirModToPath.set(m[1], p);
      const defs = [];
      for (const dm of src.matchAll(RE_EX_PUBLIC_DEF)) {
        if (!defs.includes(dm[1])) defs.push(dm[1]);
        if (defs.length >= 4) break;
      }
      exportsByFile.set(p, defs);
    } else if (/\.(?:mjs|js|cjs|ts|tsx|jsx)$/.test(p)) {
      const syms = [];
      for (const em of src.matchAll(RE_JS_EXPORT_NAME)) {
        if (!syms.includes(em[1])) syms.push(em[1]);
        if (syms.length >= 4) break;
      }
      exportsByFile.set(p, syms);
    }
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
    .map((p) => ({ path: p, deg: inDegree.get(p) ?? 0, syms: exportsByFile.get(p) ?? [] }))
    .filter((h) => h.deg >= 2)
    .sort((a, b) => b.deg - a.deg || (a.path < b.path ? -1 : 1))
    .slice(0, 4);

  if (hubs.length === 0 && districts.length === 0) return '';

  const lines = ['Repository hub topology:'];
  if (districts.length > 0) lines.push(`districts: ${districts.join(', ')}`);
  if (hubs.length > 0) {
    lines.push('hubs:');
    for (const h of hubs) {
      const symText = h.syms.length ? ` [${h.syms.slice(0, 3).join(', ')}]` : '';
      lines.push(`- ${h.path} (in=${h.deg})${symText}`);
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
