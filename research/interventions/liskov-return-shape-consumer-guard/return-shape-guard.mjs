// $0-LLM (<2ms) Liskov Return-Record Width-Subtyping Consumer Guard
// Scientific source: Barbara H. Liskov & Jeannette M. Wing (1994, ACM TOPLAS 16(6):1811-1841,
// A Behavioral Notion of Subtyping — postcondition record-width subtyping {l1..ln} <: {l1..lk}).
// Integration target: src/adapters/pi/pi-hooks.mjs (onToolResult post-edit notes, lines 1422-1437 & 1506-1534)
// and src/detectors/universal-build.mjs (complementing export-declaration header diff detection).

const RE_EXPORT_FN_START =
  /^\s*export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/gm;

const RE_REL_IMPORT_NAMED =
  /^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]\s*;?/gm;

const RE_REL_REEXPORT_NAMED =
  /^\s*export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]\s*;?/gm;

const RE_REL_REEXPORT_STAR =
  /^\s*export\s*\*\s*from\s*['"](\.[^'"]+)['"]\s*;?/gm;

function resolveRelativeModule(rel, fromFile, workspaceFiles) {
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
  const out = [];
  for (const seg of `${dir}/${rel}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  const joined = out.join('/');
  if (Object.hasOwn(workspaceFiles, joined)) return joined;
  if (Object.hasOwn(workspaceFiles, `${joined}.mjs`)) return `${joined}.mjs`;
  if (Object.hasOwn(workspaceFiles, `${joined}/index.mjs`)) return `${joined}/index.mjs`;
  return null;
}

function findMatchingBrace(code, openBraceIdx) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  for (let i = openBraceIdx; i < code.length; i++) {
    const ch = code[i];
    const prev = i > 0 ? code[i - 1] : '';
    if (prev === '\\') continue;
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Parse top-level property keys from an object literal `{ k1, k2: expr, nested: { a, b } }`
 * returning ONLY depth-1 keys (`k1`, `k2`, `nested`).
 */
export function parseTopLevelObjectKeys(objLiteral) {
  const keys = new Set();
  if (!objLiteral.startsWith('{') || !objLiteral.endsWith('}')) return keys;
  const inner = objLiteral.slice(1, -1);

  const segments = [];
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '{') brace++;
    else if (ch === '}') brace--;
    else if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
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
    const token = (colonIdx >= 0 ? cleaned.slice(0, colonIdx) : cleaned).trim();
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(token)) {
      keys.add(token);
    }
  }
  return keys;
}

/**
 * Extract `{ headerLine, returnKeys }` for each exported top-level function in `sourceCode`.
 */
export function extractExportedFunctionContracts(sourceCode) {
  const code = String(sourceCode ?? '');
  const contracts = new Map();

  for (const match of code.matchAll(RE_EXPORT_FN_START)) {
    const fnName = match[1];
    const headerText = match[0].trim();
    const openBraceIdx = match.index + match[0].lastIndexOf('{');
    const closeBraceIdx = findMatchingBrace(code, openBraceIdx);
    if (closeBraceIdx < 0) continue;

    const body = code.slice(openBraceIdx + 1, closeBraceIdx);
    const returnKeys = new Set();

    // Scan top-level return { ... } inside this function body
    const reReturnObj = /\breturn\s*\{/g;
    for (const rm of body.matchAll(reReturnObj)) {
      const braceStart = rm.index + rm[0].lastIndexOf('{');
      const braceEnd = findMatchingBrace(body, braceStart);
      if (braceEnd > braceStart) {
        for (const k of parseTopLevelObjectKeys(body.slice(braceStart, braceEnd + 1))) {
          returnKeys.add(k);
        }
      }
    }

    contracts.set(fnName, { headerText, returnKeys });
  }

  return contracts;
}

/**
 * Follow direct imports AND barrel re-exports (`export { f as g } from ...` / `export * from ...`)
 * across workspaceFiles to find every `(filePath, localCallableName)` referring to `(originPath, exportedFn)`.
 */
export function resolveTransitiveCallableBindings(originPath, exportedFn, workspaceFiles) {
  // Map modulePath -> Set of exported symbol aliases representing (originPath, exportedFn)
  const exportedAliasesByModule = new Map([[originPath, new Set([exportedFn])]]);

  let changed = true;
  while (changed) {
    changed = false;
    for (const [modPath, src] of Object.entries(workspaceFiles)) {
      if (!modPath.endsWith('.mjs')) continue;
      for (const m of String(src).matchAll(RE_REL_REEXPORT_NAMED)) {
        const targetMod = resolveRelativeModule(m[2], modPath, workspaceFiles);
        if (!targetMod || !exportedAliasesByModule.has(targetMod)) continue;
        const upstreamNames = exportedAliasesByModule.get(targetMod);
        for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
          const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
          if (!sm || !upstreamNames.has(sm[1])) continue;
          const outName = sm[2] || sm[1];
          if (!exportedAliasesByModule.has(modPath)) {
            exportedAliasesByModule.set(modPath, new Set());
          }
          if (!exportedAliasesByModule.get(modPath).has(outName)) {
            exportedAliasesByModule.get(modPath).add(outName);
            changed = true;
          }
        }
      }
      for (const m of String(src).matchAll(RE_REL_REEXPORT_STAR)) {
        const targetMod = resolveRelativeModule(m[1], modPath, workspaceFiles);
        if (!targetMod || !exportedAliasesByModule.has(targetMod)) continue;
        for (const upName of exportedAliasesByModule.get(targetMod)) {
          if (!exportedAliasesByModule.has(modPath)) {
            exportedAliasesByModule.set(modPath, new Set());
          }
          if (!exportedAliasesByModule.get(modPath).has(upName)) {
            exportedAliasesByModule.get(modPath).add(upName);
            changed = true;
          }
        }
      }
    }
  }

  const consumerBindings = [];
  for (const [filePath, src] of Object.entries(workspaceFiles)) {
    if (!filePath.endsWith('.mjs') || filePath === originPath) continue;
    for (const m of String(src).matchAll(RE_REL_IMPORT_NAMED)) {
      const targetMod = resolveRelativeModule(m[2], filePath, workspaceFiles);
      if (!targetMod || !exportedAliasesByModule.has(targetMod)) continue;
      const upstreamNames = exportedAliasesByModule.get(targetMod);
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && upstreamNames.has(sm[1])) {
          consumerBindings.push({ filePath, localName: sm[2] || sm[1] });
        }
      }
    }
  }

  return consumerBindings;
}

function escapeRx(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find untouched consumer lines that destructure `{ ... <droppedKey> ... } = localName(...)`
 * or project `<resultVar>.<droppedKey>` / `localName(...).<droppedKey>` at top level.
 * Pure, deterministic, $0-LLM, <2ms.
 */
export function findBrokenConsumerProjections({
  editedPath,
  fnName,
  droppedKeys,
  workspaceFiles,
  touchedFiles,
}) {
  const bindings = resolveTransitiveCallableBindings(editedPath, fnName, workspaceFiles);
  const hits = [];

  for (const { filePath, localName } of bindings) {
    if (touchedFiles.has(filePath)) continue;
    const src = String(workspaceFiles[filePath] ?? '');
    const lines = src.split('\n');
    const escFn = escapeRx(localName);

    // 1. Identify local result variable bindings: `const res = localName(...)`
    const resultVars = new Set();
    const rxAssignVar = new RegExp(
      `\\b(?:const|let|var)\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*=\\s*(?:await\\s+)?${escFn}\\s*\\(`,
    );
    const rxDestructCall = new RegExp(
      `\\b(?:const|let|var)\\s*\\{([^}]+)\\}\\s*=\\s*(?:await\\s+)?${escFn}\\s*\\(`,
    );

    for (let idx = 0; idx < lines.length; idx++) {
      const ln = lines[idx];
      const vm = ln.match(rxAssignVar);
      if (vm) resultVars.add(vm[1]);

      const dm = ln.match(rxDestructCall);
      if (dm) {
        const boundKeys = [...parseTopLevelObjectKeys(`{${dm[1]}}`)];
        const matchedDropped = droppedKeys.filter((k) => boundKeys.includes(k));
        if (matchedDropped.length > 0) {
          hits.push({
            filePath,
            line: idx + 1,
            keys: matchedDropped,
            snippet: ln.trim().slice(0, 96),
          });
        }
      }

      // Direct inline projection: `localName(...).<droppedKey>`
      for (const dk of droppedKeys) {
        const rxInline = new RegExp(`\\b${escFn}\\s*\\([^)]*\\)\\.${escapeRx(dk)}\\b`);
        if (rxInline.test(ln)) {
          hits.push({
            filePath,
            line: idx + 1,
            keys: [dk],
            snippet: ln.trim().slice(0, 96),
          });
        }
      }
    }

    // 2. Scan projections on resultVars (`res.<droppedKey>` without intermediate `.newWrapper.<droppedKey>`, or `const { <droppedKey> } = res`)
    if (resultVars.size > 0) {
      for (let idx = 0; idx < lines.length; idx++) {
        const ln = lines[idx];
        for (const rv of resultVars) {
          const escRv = escapeRx(rv);
          for (const dk of droppedKeys) {
            const rxDot = new RegExp(`(?:^|[^.\\w$])${escRv}\\.${escapeRx(dk)}\\b`);
            if (rxDot.test(ln)) {
              hits.push({
                filePath,
                line: idx + 1,
                keys: [dk],
                snippet: ln.trim().slice(0, 96),
              });
            }
          }
          const rxDestructVar = new RegExp(
            `\\b(?:const|let|var)\\s*\\{([^}]+)\\}\\s*=\\s*${escRv}\\b(?!\\.)`,
          );
          const dvm = ln.match(rxDestructVar);
          if (dvm) {
            const boundKeys = [...parseTopLevelObjectKeys(`{${dvm[1]}}`)];
            const matchedDropped = droppedKeys.filter((k) => boundKeys.includes(k));
            if (matchedDropped.length > 0) {
              hits.push({
                filePath,
                line: idx + 1,
                keys: matchedDropped,
                snippet: ln.trim().slice(0, 96),
              });
            }
          }
        }
      }
    }
  }

  // Deduplicate by filePath:line
  const dedup = new Map();
  for (const h of hits) {
    const k = `${h.filePath}:${h.line}`;
    if (!dedup.has(k)) {
      dedup.set(k, { ...h, keys: [...new Set(h.keys)] });
    } else {
      const cur = dedup.get(k);
      cur.keys = [...new Set([...cur.keys, ...h.keys])];
    }
  }
  return [...dedup.values()].slice(0, 8);
}

/**
 * Compute the post-edit hook note for one of the 3 registered arms in Study BJ-2.
 */
export function buildPostEditReturnShapeNote({
  editedPath,
  preContent,
  postContent,
  workspaceFiles,
  touchedFiles,
  arm,
}) {
  const preContracts = extractExportedFunctionContracts(preContent);
  const postContracts = extractExportedFunctionContracts(postContent);

  if (arm === 'stock-header-only-hook') {
    // Models shipped/AY-2 export-header diff check: fires ONLY if an exported declaration header changed
    const headerChangedFns = [];
    for (const [fnName, pre] of preContracts.entries()) {
      const post = postContracts.get(fnName);
      if (!post || post.headerText !== pre.headerText) {
        headerChangedFns.push(fnName);
      }
    }
    if (headerChangedFns.length === 0) return '';
    return `[Modulator] Export declaration header changed for: ${headerChangedFns.join(', ')}.`;
  }

  // Compute Liskov return-record width-subtyping violations (dropped top-level return keys)
  const violations = [];
  for (const [fnName, pre] of preContracts.entries()) {
    const post = postContracts.get(fnName);
    if (!post || pre.returnKeys.size === 0) continue;
    const droppedKeys = [...pre.returnKeys].filter((k) => !post.returnKeys.has(k));
    if (droppedKeys.length > 0) {
      violations.push({ fnName, droppedKeys });
    }
  }

  if (violations.length === 0) return '';

  if (arm === 'matched-trigger-return-shape-reminder') {
    return violations
      .map(
        (v) =>
          `[Modulator] You changed the returned object properties of exported function '${v.fnName}' (dropped top-level key(s): ${v.droppedKeys.join(', ')}); check sibling callers across the repository for outdated destructuring or property access.`,
      )
      .join('\n');
  }

  if (arm === 'liskov-return-projection-slice') {
    const blocks = [];
    for (const v of violations) {
      const hits = findBrokenConsumerProjections({
        editedPath,
        fnName: v.fnName,
        droppedKeys: v.droppedKeys,
        workspaceFiles,
        touchedFiles,
      });
      if (hits.length === 0) continue;
      const usedDropped = [...new Set(hits.flatMap((h) => h.keys))];
      const lines = hits.map((h) => `  - ${h.filePath}:${h.line}: ${h.snippet}`);
      blocks.push(
        `[Modulator return-shape guard] Function '${v.fnName}' dropped top-level return key(s) [${usedDropped.join(', ')}] still projected by ${hits.length} untouched caller site(s):\n${lines.join('\n')}`,
      );
    }
    return blocks.join('\n');
  }

  throw new Error(`Unknown return-shape arm: ${arm}`);
}
