// Deterministic $0-LLM (<2ms) Liskov-Wing (1994) Return-Record Width-Subtyping Consumer Guard.
// Fires strictly when an edit to an exported JS/TS function drops one or more top-level returned
// object-literal keys while untouched direct or barrel-aliased workspace callers still destructure
// or project those dropped keys. Zero warnings on additive width-subtype extensions.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isTestFilePath } from '../../habit-guards.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'dist', 'build', 'target',
  '.next', '.nuxt', '.cache', 'vendor', 'coverage', 'tmp',
]);
const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const MAX_SCAN_FILES = 320;
const MAX_SCAN_BYTES = 160 * 1024;

const RE_EXPORT_FN_START =
  /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{]*>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/gm;
const RE_REL_IMPORT_NAMED =
  /^\s*import\s*(?:type\s+)?\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]\s*;?/gm;
const RE_REL_REEXPORT_NAMED =
  /^\s*export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]\s*;?/gm;
const RE_REL_REEXPORT_STAR =
  /^\s*export\s*\*\s*from\s*['"](\.[^'"]+)['"]\s*;?/gm;

function escapeRx(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectJsWorkspaceFiles(cwd) {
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
      if (!ent.isFile() || !JS_EXTS.has(extname(ent.name).toLowerCase())) continue;
      if (isTestFilePath(rel)) continue;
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

function resolveRelativeJs(fromFile, spec, fileMap) {
  if (!spec.startsWith('.')) return null;
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
  const out = [];
  for (const seg of `${dir}/${spec}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  const stem = out.join('/');
  const candidates = [
    stem,
    stem.replace(/\.js$/, '.ts'),
    stem.replace(/\.mjs$/, '.mts'),
    `${stem}.mjs`, `${stem}.js`, `${stem}.ts`, `${stem}.tsx`, `${stem}.cjs`,
    `${stem}/index.mjs`, `${stem}/index.js`, `${stem}/index.ts`,
  ];
  return candidates.find((c) => fileMap.has(c)) ?? null;
}

function findMatchingBrace(code, openBraceIdx) {
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = openBraceIdx; i < code.length; i += 1) {
    const ch = code[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function parseTopLevelObjectKeys(objLiteral) {
  const keys = new Set();
  if (!objLiteral.startsWith('{') || !objLiteral.endsWith('}')) return keys;
  const inner = objLiteral.slice(1, -1);

  const segments = [];
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '{') brace += 1;
    else if (ch === '}') brace -= 1;
    else if (ch === '(') paren += 1;
    else if (ch === ')') paren -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket -= 1;
    else if (ch === ',' && brace === 0 && paren === 0 && bracket === 0) {
      segments.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(inner.slice(start));

  for (const rawSeg of segments) {
    const cleaned = rawSeg.replace(/\/\/[^\n]*/g, '').trim();
    if (!cleaned || cleaned.startsWith('...')) continue;
    const colonIdx = cleaned.indexOf(':');
    const token = (colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned)
      .replace(/^\s*(?:readonly|async)\s+/, '')
      .trim();
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(token)) {
      keys.add(token);
    }
  }
  return keys;
}

export function extractExportedReturnKeyMap(sourceCode) {
  const code = String(sourceCode ?? '');
  const contracts = new Map();
  for (const match of code.matchAll(RE_EXPORT_FN_START)) {
    const fnName = match[1];
    const openBraceIdx = match.index + match[0].lastIndexOf('{');
    const closeBraceIdx = findMatchingBrace(code, openBraceIdx);
    if (closeBraceIdx < 0) continue;
    const body = code.slice(openBraceIdx + 1, closeBraceIdx);
    const returnKeys = new Set();
    let hasSpreadReturn = false;
    for (const rm of body.matchAll(/\breturn\s*\{/g)) {
      const braceStart = rm.index + rm[0].lastIndexOf('{');
      const braceEnd = findMatchingBrace(body, braceStart);
      if (braceEnd > braceStart) {
        const slice = body.slice(braceStart, braceEnd + 1);
        if (/\.\.\./.test(slice)) hasSpreadReturn = true;
        for (const k of parseTopLevelObjectKeys(slice)) returnKeys.add(k);
      }
    }
    if (!hasSpreadReturn && returnKeys.size > 0) {
      contracts.set(fnName, returnKeys);
    }
  }
  return contracts;
}

function resolveTransitiveCallers(originPath, exportedFn, fileMap) {
  const exportedAliasesByModule = new Map([[originPath, new Set([exportedFn])]]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [modPath, src] of fileMap.entries()) {
      for (const m of src.matchAll(RE_REL_REEXPORT_NAMED)) {
        const targetMod = resolveRelativeJs(modPath, m[2], fileMap);
        if (!targetMod || !exportedAliasesByModule.has(targetMod)) continue;
        const upstreamNames = exportedAliasesByModule.get(targetMod);
        for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
          const sm = spec.replace(/^type\s+/, '').match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
          if (!sm || !upstreamNames.has(sm[1])) continue;
          const outName = sm[2] || sm[1];
          if (!exportedAliasesByModule.has(modPath)) exportedAliasesByModule.set(modPath, new Set());
          if (!exportedAliasesByModule.get(modPath).has(outName)) {
            exportedAliasesByModule.get(modPath).add(outName);
            changed = true;
          }
        }
      }
      for (const m of src.matchAll(RE_REL_REEXPORT_STAR)) {
        const targetMod = resolveRelativeJs(modPath, m[1], fileMap);
        if (!targetMod || !exportedAliasesByModule.has(targetMod)) continue;
        for (const upName of exportedAliasesByModule.get(targetMod)) {
          if (!exportedAliasesByModule.has(modPath)) exportedAliasesByModule.set(modPath, new Set());
          if (!exportedAliasesByModule.get(modPath).has(upName)) {
            exportedAliasesByModule.get(modPath).add(upName);
            changed = true;
          }
        }
      }
    }
  }

  const bindings = [];
  for (const [filePath, src] of fileMap.entries()) {
    if (filePath === originPath) continue;
    for (const m of src.matchAll(RE_REL_IMPORT_NAMED)) {
      const targetMod = resolveRelativeJs(modPathOrFile(filePath), m[2], fileMap);
      if (!targetMod || !exportedAliasesByModule.has(targetMod)) continue;
      const upstreamNames = exportedAliasesByModule.get(targetMod);
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.replace(/^type\s+/, '').match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && upstreamNames.has(sm[1])) {
          bindings.push({ filePath, localName: sm[2] || sm[1] });
        }
      }
    }
  }
  return bindings;
}

function modPathOrFile(p) {
  return p;
}

export function buildReturnShapeConsumerNote(cwd, editedRelPath, beforeText, afterText) {
  if (!cwd || !editedRelPath || !beforeText || !afterText) return null;
  const rel = String(editedRelPath).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!JS_EXTS.has(extname(rel).toLowerCase()) || isTestFilePath(rel)) return null;

  const preMap = extractExportedReturnKeyMap(beforeText);
  if (preMap.size === 0) return null;
  const postMap = extractExportedReturnKeyMap(afterText);

  const violations = [];
  for (const [fnName, preKeys] of preMap.entries()) {
    const postKeys = postMap.get(fnName);
    if (!postKeys) continue;
    const droppedKeys = [...preKeys].filter((k) => !postKeys.has(k));
    if (droppedKeys.length > 0) violations.push({ fnName, droppedKeys });
  }
  if (violations.length === 0) return null;

  const fileMap = collectJsWorkspaceFiles(cwd);
  if (!fileMap.has(rel)) fileMap.set(rel, afterText);

  const blocks = [];
  const changes = [];
  for (const { fnName, droppedKeys } of violations) {
    const bindings = resolveTransitiveCallers(rel, fnName, fileMap);
    const dedup = new Map();

    for (const { filePath, localName } of bindings) {
      const src = fileMap.get(filePath) ?? '';
      const lines = src.split('\n');
      const escFn = escapeRx(localName);
      const resultVars = new Set();
      const rxAssignVar = new RegExp(
        `\\b(?:const|let|var)\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*=\\s*(?:await\\s+)?${escFn}\\s*\\(`,
      );
      const rxDestructCall = new RegExp(
        `\\b(?:const|let|var)\\s*\\{([^}]+)\\}\\s*=\\s*(?:await\\s+)?${escFn}\\s*\\(`,
      );

      for (let idx = 0; idx < lines.length; idx += 1) {
        const ln = lines[idx];
        const vm = ln.match(rxAssignVar);
        if (vm) resultVars.add(vm[1]);
        const dm = ln.match(rxDestructCall);
        if (dm) {
          const boundKeys = [...parseTopLevelObjectKeys(`{${dm[1]}}`)];
          const matched = droppedKeys.filter((k) => boundKeys.includes(k));
          if (matched.length > 0) {
            dedup.set(`${filePath}:${idx + 1}`, {
              filePath,
              line: idx + 1,
              keys: matched,
              snippet: ln.trim().slice(0, 110),
            });
          }
        }
        for (const dk of droppedKeys) {
          const rxInline = new RegExp(`\\b${escFn}\\s*\\([^)]*\\)\\.${escapeRx(dk)}\\b`);
          if (rxInline.test(ln)) {
            const k = `${filePath}:${idx + 1}`;
            const cur = dedup.get(k);
            dedup.set(k, {
              filePath,
              line: idx + 1,
              keys: cur ? [...new Set([...cur.keys, dk])] : [dk],
              snippet: ln.trim().slice(0, 110),
            });
          }
        }
      }

      if (resultVars.size > 0) {
        for (let idx = 0; idx < lines.length; idx += 1) {
          const ln = lines[idx];
          for (const rv of resultVars) {
            const escRv = escapeRx(rv);
            for (const dk of droppedKeys) {
              const rxDot = new RegExp(`(?:^|[^.\\w$])${escRv}\\.${escapeRx(dk)}\\b`);
              if (rxDot.test(ln)) {
                const k = `${filePath}:${idx + 1}`;
                const cur = dedup.get(k);
                dedup.set(k, {
                  filePath,
                  line: idx + 1,
                  keys: cur ? [...new Set([...cur.keys, dk])] : [dk],
                  snippet: ln.trim().slice(0, 110),
                });
              }
            }
            const rxDestructVar = new RegExp(
              `\\b(?:const|let|var)\\s*\\{([^}]+)\\}\\s*=\\s*${escRv}\\b(?!\\.)`,
            );
            const dvm = ln.match(rxDestructVar);
            if (dvm) {
              const boundKeys = [...parseTopLevelObjectKeys(`{${dvm[1]}}`)];
              const matched = droppedKeys.filter((k) => boundKeys.includes(k));
              if (matched.length > 0) {
                const k = `${filePath}:${idx + 1}`;
                const cur = dedup.get(k);
                dedup.set(k, {
                  filePath,
                  line: idx + 1,
                  keys: cur ? [...new Set([...cur.keys, ...matched])] : matched,
                  snippet: ln.trim().slice(0, 110),
                });
              }
            }
          }
        }
      }
    }

    const hits = [...dedup.values()].slice(0, 6);
    if (hits.length === 0) continue;
    const usedDropped = [...new Set(hits.flatMap((h) => h.keys))];
    changes.push([fnName, usedDropped]);
    blocks.push(
      `[Return-shape contract] Exported function '${fnName}' dropped top-level return key(s) [${usedDropped.join(', ')}] still projected by ${hits.length} caller site(s):\n${hits.map((h) => `  - ${h.filePath}:${h.line}: ${h.snippet}`).join('\n')}`,
    );
  }

  return blocks.length > 0 ? { key: JSON.stringify([editedRelPath, changes]), text: blocks.join('\n') } : null;
}
