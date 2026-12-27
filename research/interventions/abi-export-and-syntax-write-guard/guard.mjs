/**
 * Zero-LLM In-Process ESM Syntax & Exported-ABI Monotonicity Guard (`< 2ms`, pure Node.js stdlib).
 *
 * Designed as a direct drop-in upgrade for:
 *   - `src/partial-write.mjs` (`checkAbruptSourceEnd` & `createPartialWriteRecovery`, lines 88-184)
 *   - `src/engine.mjs` (`partial_write_recovery` hook in `toolResult()`, lines 491-502)
 *
 * Fixes two production blind spots in `src/partial-write.mjs`:
 *   1. Destructive `write` / `edit` Export Clobber: dropping an existing `export` symbol that is still
 *      statically imported by >= 1 sibling workspace module (valid EOF syntax, fatal link-time SyntaxError).
 *   2. Mid-File Syntax Errors: duplicate `const`/`let` bindings, stray braces, or broken `import`/`export`
 *      clauses where `checkAbruptSourceEnd` returns `{ truncated: false }`.
 */

import { posix } from 'node:path';
import vm from 'node:vm';

/**
 * Extract top-level exported symbol declarations from an ES Module source string.
 * Returns `Map<exportedName, { name: string, kind: string, line: number, header: string }>`.
 */
export function extractModuleExports(source) {
  const norm = String(source ?? '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  const exportsMap = new Map();

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const lineNo = idx + 1;
    let m = /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/.exec(line);
    if (m) {
      exportsMap.set(m[1], {
        name: m[1],
        kind: 'function',
        line: lineNo,
        header: line.trim().replace(/\s*\{?\s*$/, ''),
      });
      continue;
    }
    m = /^\s*export\s+class\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (m) {
      exportsMap.set(m[1], {
        name: m[1],
        kind: 'class',
        line: lineNo,
        header: line.trim().replace(/\s*\{?\s*$/, ''),
      });
      continue;
    }
    m = /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (m) {
      exportsMap.set(m[1], {
        name: m[1],
        kind: 'const',
        line: lineNo,
        header: line.trim().slice(0, 96),
      });
      continue;
    }
    m = /^\s*export\s+default\b/.exec(line);
    if (m) {
      exportsMap.set('default', {
        name: 'default',
        kind: 'default',
        line: lineNo,
        header: line.trim().slice(0, 96),
      });
    }
  }

  const blockRe = /(?:^|\n)[ \t]*export[ \t]*\{([^}]*)\}/g;
  let bm;
  while ((bm = blockRe.exec(norm)) !== null) {
    const beforeLines = norm.slice(0, bm.index + (bm[0].startsWith('\n') ? 1 : 0)).split('\n').length;
    const parts = bm[1].split(',').map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      const pm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
      if (pm) {
        const exportedName = pm[2] || pm[1];
        if (!exportsMap.has(exportedName)) {
          exportsMap.set(exportedName, {
            name: exportedName,
            kind: 'reexport',
            line: beforeLines,
            header: `export { ${part} }`,
          });
        }
      }
    }
  }
  return exportsMap;
}

function resolveRelativeImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const baseDir = posix.dirname(fromFile);
  return posix.normalize(posix.join(baseDir, specifier));
}

/**
 * Scan all sibling ESM files in `files` (`otherPath !== targetPath`) for static ESM imports/re-exports
 * targeting `targetPath`.
 * Returns `Map<exportedSymbol, Array<{ importer: string, line: number }>>`.
 */
export function scanWorkspaceImporters(files, targetPath) {
  const importersBySymbol = new Map();
  for (const [filePath, rawSource] of Object.entries(files)) {
    if (filePath === targetPath || !/\.(?:mjs|js)$/.test(filePath)) continue;
    const source = String(rawSource ?? '').replace(/\r\n/g, '\n');
    const importRe = /(?:^|\n)[ \t]*(?:import|export)[ \t]+([\s\S]*?)[ \t]+from[ \t]+['"]([^'"]+)['"]/g;
    let m;
    while ((m = importRe.exec(source)) !== null) {
      const resolved = resolveRelativeImport(filePath, m[2]);
      if (resolved !== targetPath) continue;
      const lineNo = source.slice(0, m.index + (m[0].startsWith('\n') ? 1 : 0)).split('\n').length;
      const clause = m[1].trim();
      const syms = [];
      const defMatch = /^([A-Za-z_$][\w$]*)(?:\s*,\s*([\s\S]+))?$/.exec(clause);
      let rest = clause;
      if (defMatch && !clause.startsWith('{') && !clause.startsWith('*')) {
        syms.push('default');
        rest = defMatch[2] ? defMatch[2].trim() : '';
      }
      const braceMatch = /\{([^}]*)\}/.exec(rest);
      if (braceMatch) {
        for (const p of braceMatch[1].split(',').map((x) => x.trim()).filter(Boolean)) {
          const pm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+[A-Za-z_$][\w$]*)?$/.exec(p);
          if (pm) syms.push(pm[1]);
        }
      }
      for (const sym of syms) {
        if (!importersBySymbol.has(sym)) importersBySymbol.set(sym, []);
        importersBySymbol.get(sym).push({ importer: filePath, line: lineNo });
      }
    }
  }
  return importersBySymbol;
}

function formatSyntaxDiagnostic(normSource, filename, err) {
  const stack = String(err?.stack ?? '');
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineMatch = new RegExp(`${escaped}:(\\d+)`).exec(stack);
  const lines = normSource.split('\n');
  const line = lineMatch ? Math.min(Math.max(1, Number(lineMatch[1])), lines.length) : lines.length;
  const lo = Math.max(1, line - 3);
  const hi = Math.min(lines.length, line + 3);
  const excerpt = [];
  for (let ln = lo; ln <= hi; ln++) {
    const marker = ln === line ? '>' : ' ';
    excerpt.push(`${marker} ${String(ln).padStart(3, ' ')} | ${lines[ln - 1]}`);
  }
  return {
    ok: false,
    line,
    message: String(err?.message ?? 'syntax error'),
    excerpt: excerpt.join('\n'),
  };
}

/**
 * In-process (< 0.5ms, zero subprocess) line-preserving ESM syntax checker using V8 `vm.Script`.
 * Catches both EOF truncations and mid-file syntax/binding errors (duplicate `let`/`const`, import
 * collisions, unbalanced braces, malformed import/export clauses) with exact 1-based line numbers.
 */
export function checkEsmSyntaxInProcess(source, filename = 'module.mjs') {
  const norm = String(source ?? '').replace(/\r\n/g, '\n');
  const preserveLines = (s) => s.replace(/[^\n]/g, ' ');
  let s = norm;

  s = s.replace(/^([ \t]*)import[ \t]+['"][^'"\n]+['"][ \t]*;?/gm, (m) => preserveLines(m));
  s = s.replace(/^([ \t]*)import[ \t]+([\s\S]*?)[ \t]+from[ \t]+['"][^'"\n]+['"][ \t]*;?/gm, (m, _ws, clause) => {
    const newlines = (m.match(/\n/g) || []).join('');
    const cleaned = clause.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const names = [];
    const validateNamed = (inner) => {
      const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
      for (const p of parts) {
        const mm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(p);
        if (!mm) return false;
        names.push(mm[2] || mm[1]);
      }
      return true;
    };
    let ok = false;
    let rest = cleaned;
    const defMatch = /^([A-Za-z_$][\w$]*)\s*(?:,\s*([\s\S]+))?$/.exec(rest);
    if (defMatch) {
      names.push(defMatch[1]);
      rest = defMatch[2] ? defMatch[2].trim() : '';
      if (!rest) ok = true;
    }
    if (!ok && rest) {
      const nsMatch = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(rest);
      const braceMatch = /^\{([\s\S]*)\}$/.exec(rest);
      if (nsMatch) {
        names.push(nsMatch[1]);
        ok = true;
      } else if (braceMatch && !/[{}]/.test(braceMatch[1]) && validateNamed(braceMatch[1])) {
        ok = true;
      }
    }
    if (!ok) return m;
    const decl = names.length ? `let ${names.join(', ')};` : '';
    return decl + newlines;
  });

  s = s.replace(/^([ \t]*)export[ \t]+default[ \t]+/gm, '$1void ');
  s = s.replace(
    /^([ \t]*)export[ \t]+\{([^}]*)\}(?:[ \t]+from[ \t]+['"][^'"\n]+['"])?[ \t]*;?/gm,
    (m, _ws, inner) => {
      if (/[{}]/.test(inner)) return m;
      const parts = inner.split(',').map((p) => p.trim()).filter(Boolean);
      const refs = [];
      for (const p of parts) {
        const mm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(p);
        if (!mm) return m;
        if (!/\bfrom\b/.test(m)) refs.push(mm[1]);
      }
      const newlines = (m.match(/\n/g) || []).join('');
      return (refs.length ? `void (${refs.join(', ')});` : '') + newlines;
    }
  );
  s = s.replace(
    /^([ \t]*)export[ \t]+\*(?:[ \t]+as[ \t]+[A-Za-z_$][\w$]*)?[ \t]+from[ \t]+['"][^'"\n]+['"][ \t]*;?/gm,
    (m) => preserveLines(m)
  );
  s = s.replace(/^([ \t]*)export[ \t]+(?=(?:async[ \t]+)?function\b|class\b|const\b|let\b|var\b)/gm, '$1       ');

  try {
    new vm.Script(`'use strict';${s}`, { filename });
    return { ok: true };
  } catch (err) {
    const msg = String(err?.message ?? 'syntax error');
    if (/await is only valid in async functions/i.test(msg)) {
      try {
        new vm.Script(`(async function(){'use strict';${s}\n})`, { filename });
        return { ok: true };
      } catch (err2) {
        return formatSyntaxDiagnostic(norm, filename, err2);
      }
    }
    return formatSyntaxDiagnostic(norm, filename, err);
  }
}

/**
 * Faithful baseline replication of `src/partial-write.mjs` (`checkAbruptSourceEnd` + `createPartialWriteRecovery`):
 * only fires on `write_file` when syntax fails specifically with EOF truncation (`Unexpected end of input` or
 * unclosed trailing `)` / `/*`).
 */
export function stockEofPartialWriteCheck(path, content) {
  const syn = checkEsmSyntaxInProcess(content, path);
  if (syn.ok) return null;
  const msg = syn.message;
  if (
    msg === 'Unexpected end of input' ||
    (msg === 'missing ) after argument list' && checkEsmSyntaxInProcess(`${content})`, path).ok) ||
    (msg === 'Invalid or unexpected token' && content.lastIndexOf('/*') > content.lastIndexOf('*/'))
  ) {
    return `[partial-write-recovery] The saved source (${path}) appears to end abruptly (${msg}). Complete the truncated suffix and verify the result.`;
  }
  return null;
}

/**
 * Evaluate post-mutation write/edit feedback under one of the 3 registered arms:
 *   - `stock-eof-partial-write`
 *   - `prose-preserve-exports-reminder`
 *   - `abi-symbol-and-syntax-guard`
 */
export function evaluateWriteGuard({ arm, toolName, path, baselineContent, prevContent, nextContent, files }) {
  if (!/\.(?:mjs|js)$/.test(path)) return { note: '', kind: 'none' };

  if (arm === 'stock-eof-partial-write') {
    if (toolName === 'write_file') {
      const eof = stockEofPartialWriteCheck(path, nextContent);
      if (eof) return { note: eof, kind: 'eof_truncation' };
    }
    return { note: '', kind: 'none' };
  }

  if (arm === 'prose-preserve-exports-reminder') {
    const eof = toolName === 'write_file' ? stockEofPartialWriteCheck(path, nextContent) : null;
    const reminder = `[Modulator write-hygiene] Verify that your change to ${path} preserves valid ESM syntax and retains every exported symbol still imported by sibling modules in the workspace.`;
    return {
      note: eof ? `${eof}\n${reminder}` : reminder,
      kind: eof ? 'eof_plus_prose' : 'prose_reminder',
    };
  }

  if (arm === 'abi-symbol-and-syntax-guard') {
    const syn = checkEsmSyntaxInProcess(nextContent, path);
    if (!syn.ok) {
      return {
        kind: 'syntax_error',
        note: `[Modulator syntax-guard] SyntaxError in ${path}:${syn.line} — ${syn.message}\n${syn.excerpt}\nRepair the syntax error in ${path} before moving on or finishing.`,
      };
    }

    const referenceSource = typeof baselineContent === 'string' ? baselineContent : prevContent;
    if (typeof referenceSource === 'string') {
      const origExports = extractModuleExports(referenceSource);
      const nextExports = extractModuleExports(nextContent);
      const importers = scanWorkspaceImporters(files, path);
      const broken = [];
      for (const [sym, meta] of origExports.entries()) {
        if (!nextExports.has(sym) && importers.has(sym)) {
          const sites = importers
            .get(sym)
            .map((x) => `${x.importer}:${x.line}`)
            .join(', ');
          broken.push(
            `- Removed export '${sym}' (originally at ${path}:${meta.line}: \`${meta.header}\`), still imported by ${sites}.`
          );
        }
      }
      if (broken.length > 0) {
        return {
          kind: 'abi_export_clobber',
          note: `[Modulator ABI-guard] Breaking ESM export removal in ${path}:\n${broken.join('\n')}\nRestore or forward the removed export(s) in ${path} (or update every importing sibling module) so downstream ESM module linking does not fail with SyntaxError.`,
        };
      }
    }
    return { note: '', kind: 'none' };
  }

  throw new Error(`Unknown write-guard arm: ${arm}`);
}
