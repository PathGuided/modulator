// $0-LLM (<2ms) Nystrom Function-Color & Lucassen-Gifford Effect-Polymorphism Caller Guard
// Scientific sources: Bob Nystrom (2015, "What Color is Your Function?") &
// John M. Lucassen & David K. Gifford (1988, POPL, "Polymorphic Effect Systems").
// Integration point: src/adapters/pi/pi-hooks.mjs (onToolResult post-edit notes, lines 1422-1445 & 1506-1534)
// and src/detectors/universal-build.mjs (edit_applied, lines 271-279).

const RE_EXPORT_FN_DECL =
  /^\s*export\s+(async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*\{/gm;

const RE_EXPORT_ARROW_DECL =
  /^\s*export\s+(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/gm;

const RE_ANY_ENCLOSING_FN =
  /^\s*(?:export\s+)?(async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*\{/gm;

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

function bodyReturnsExplicitPromise(body) {
  return /\breturn\s+(?:new\s+Promise\s*\(|Promise\.(?:resolve|reject|all|race|allSettled)\s*\(|[^;\n]+\.then\s*\()/.test(
    body,
  );
}

/**
 * Extract `{ isAsync }` effect color for every exported function/arrow symbol in `sourceCode`.
 */
export function extractExportedFunctionColors(sourceCode) {
  const code = String(sourceCode ?? '');
  const colors = new Map();

  for (const m of code.matchAll(RE_EXPORT_FN_DECL)) {
    const hasAsyncKw = Boolean(m[1]);
    const fnName = m[2];
    const openIdx = m.index + m[0].lastIndexOf('{');
    const closeIdx = findMatchingBrace(code, openIdx);
    const body = closeIdx > openIdx ? code.slice(openIdx + 1, closeIdx) : '';
    colors.set(fnName, {
      isAsync: hasAsyncKw || bodyReturnsExplicitPromise(body),
    });
  }

  for (const m of code.matchAll(RE_EXPORT_ARROW_DECL)) {
    const fnName = m[1];
    const hasAsyncKw = Boolean(m[2]);
    const afterArrow = code.slice(m.index + m[0].length).trimStart();
    let body = '';
    if (afterArrow.startsWith('{')) {
      const openIdx = code.indexOf('{', m.index + m[0].length);
      const closeIdx = findMatchingBrace(code, openIdx);
      body = closeIdx > openIdx ? code.slice(openIdx + 1, closeIdx) : '';
    } else {
      const lineEnd = afterArrow.indexOf('\n');
      body = `return ${lineEnd >= 0 ? afterArrow.slice(0, lineEnd) : afterArrow}`;
    }
    colors.set(fnName, {
      isAsync: hasAsyncKw || bodyReturnsExplicitPromise(body),
    });
  }

  return colors;
}

export function resolveTransitiveCallableBindings(originPath, exportedFn, workspaceFiles) {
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
          if (!exportedAliasesByModule.has(modPath)) exportedAliasesByModule.set(modPath, new Set());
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
          if (!exportedAliasesByModule.has(modPath)) exportedAliasesByModule.set(modPath, new Set());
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

function extractEnclosingFunctions(code) {
  const spans = [];
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '\n') lineStarts.push(i + 1);
  }
  const offsetToLine = (off) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= off) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi + 1;
  };

  for (const m of code.matchAll(RE_ANY_ENCLOSING_FN)) {
    const isAsync = Boolean(m[1]);
    const name = m[2];
    const openIdx = m.index + m[0].lastIndexOf('{');
    const closeIdx = findMatchingBrace(code, openIdx);
    if (closeIdx > openIdx) {
      spans.push({
        name,
        isAsync,
        startLine: offsetToLine(m.index),
        endLine: offsetToLine(closeIdx),
        body: code.slice(openIdx + 1, closeIdx),
      });
    }
  }
  return spans;
}

function classifyCallHazard(line, localName, enclosingBody, assignedVar) {
  const esc = escapeRx(localName);
  if (/\.(?:filter|every|some|find|findIndex)\s*\(/.test(line)) {
    return '[FILTER-PROMISE]';
  }
  if (
    new RegExp(`!\\s*${esc}\\s*\\(|\\bBoolean\\s*\\(\\s*${esc}\\s*\\(|\\bif\\s*\\([^)]*\\b${esc}\\s*\\(`).test(
      line,
    ) ||
    new RegExp(`\\b${esc}\\s*\\([^)]*\\)\\s*\\?`).test(line)
  ) {
    return '[TRUTHY-PROMISE-GUARD]';
  }
  if (new RegExp(`\\b(?:const|let|var)\\s*\\{[^}]+\\}\\s*=\\s*${esc}\\s*\\(`).test(line)) {
    return '[DESTRUCTURE-PROMISE]';
  }
  if (
    new RegExp(`\\$\\{[^}]*\\b${esc}\\s*\\(`).test(line) ||
    new RegExp(`['"\`]\\s*\\+\\s*${esc}\\s*\\(|${esc}\\s*\\([^)]*\\)\\s*\\+\\s*['"\`]`).test(line)
  ) {
    return '[INTERP-PROMISE]';
  }

  if (assignedVar && enclosingBody) {
    const escV = escapeRx(assignedVar);
    if (new RegExp(`\\$\\{\\s*${escV}\\s*\\}|['"\`]\\s*\\+\\s*${escV}\\b|\\b${escV}\\s*\\+\\s*['"\`]`).test(enclosingBody)) {
      if (new RegExp(`\\bBoolean\\s*\\(\\s*${escV}\\s*\\)|\\bif\\s*\\(\\s*!?\\s*${escV}\\s*\\)|\\b${escV}\\s*\\?`).test(enclosingBody)) {
        // Both guard and template interpolation or ternary
        if (new RegExp(`\\$\\{\\s*${escV}\\s*\\}`).test(enclosingBody)) return '[INTERP-PROMISE]';
      }
      return '[INTERP-PROMISE]';
    }
    if (new RegExp(`\\bBoolean\\s*\\(\\s*${escV}\\s*\\)|!\\s*${escV}\\b|\\bif\\s*\\(\\s*${escV}\\s*\\)|\\b${escV}\\s*\\?`).test(enclosingBody)) {
      return '[TRUTHY-PROMISE-GUARD]';
    }
    if (new RegExp(`\\b${escV}\\.(?!then\\b|catch\\b|finally\\b)[A-Za-z_$]`).test(enclosingBody)) {
      return '[DESTRUCTURE-PROMISE]';
    }
  }

  return '[UNAWAITED-CALL]';
}

/**
 * Scan workspace callers for un-awaited invocations of `(editedPath, fnName)`.
 * Pure, deterministic, $0-LLM, <2ms.
 */
export function findUnawaitedAsyncCallSites(editedPath, fnName, workspaceFiles) {
  const bindings = resolveTransitiveCallableBindings(editedPath, fnName, workspaceFiles);
  const hits = [];

  for (const { filePath, localName } of bindings) {
    const src = String(workspaceFiles[filePath] ?? '');
    const lines = src.split('\n');
    const fnSpans = extractEnclosingFunctions(src);
    const esc = escapeRx(localName);
    const rxCall = new RegExp(`\\b${esc}\\s*\\(`);
    const rxCallbackRef = new RegExp(`\\.(?:filter|every|some|find|findIndex)\\s*\\(\\s*${esc}\\s*\\)`);

    for (let idx = 0; idx < lines.length; idx++) {
      const lineNo = idx + 1;
      const ln = lines[idx];
      const trimmed = ln.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('import ') || trimmed.startsWith('export ')) {
        if (!rxCall.test(trimmed) && !rxCallbackRef.test(trimmed)) continue;
      }
      if (!rxCall.test(ln) && !rxCallbackRef.test(ln)) continue;

      const enclosing = fnSpans.find((sp) => lineNo >= sp.startLine && lineNo <= sp.endLine) ?? null;

      // Safe Case 1: `await localName(...)`
      if (new RegExp(`\\bawait\\s+${esc}\\s*\\(`).test(ln)) continue;

      // Safe Case 2: `localName(...).then(` or `Promise.all/race/allSettled(...localName(...)...)`
      if (new RegExp(`\\b${esc}\\s*\\([^;]*\\)\\s*\\.\\s*then\\s*\\(`).test(ln)) continue;
      if (/\bPromise\.(?:all|allSettled|race|any)\s*\(/.test(ln) && !/\.(?:filter|every|some|find)\s*\(/.test(ln)) {
        continue;
      }

      // Safe Case 3: direct `return localName(...)` from an ALREADY-async wrapper function
      if (enclosing?.isAsync && new RegExp(`^\\s*return\\s+${esc}\\s*\\([^;]*\\)\\s*;?\\s*$`).test(ln)) {
        continue;
      }

      // Safe Case 4: `const p = localName(...)` where `p` is later awaited (`await p`) in an async function without sync hazard use
      const varAssign = ln.match(
        new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*=\\s*${esc}\\s*\\(`),
      );
      if (varAssign && enclosing?.isAsync) {
        const vName = varAssign[1];
        const hasLaterAwait = new RegExp(`\\bawait\\s+${escapeRx(vName)}\\b`).test(enclosing.body);
        if (hasLaterAwait) continue;
      }

      const hazard = classifyCallHazard(
        ln,
        localName,
        enclosing?.body ?? '',
        varAssign ? varAssign[1] : null,
      );
      const callerDirective = enclosing
        ? enclosing.isAsync
          ? `async fn '${enclosing.name}' -> add await${hazard === '[FILTER-PROMISE]' ? ' via Promise.all' : ''}`
          : `sync fn '${enclosing.name}' -> mark '${enclosing.name}' async, await call, & check '${enclosing.name}' callers`
        : 'top-level -> add await';

      hits.push({
        filePath,
        line: lineNo,
        hazard,
        callerName: enclosing?.name ?? null,
        callerIsAsync: enclosing?.isAsync ?? false,
        callerDirective,
        snippet: trimmed.slice(0, 88),
      });
    }
  }

  return hits.slice(0, 8);
}

/**
 * Build the post-edit hook note for one of the 3 registered arms in Study BL-1.
 */
export function buildPostEditAsyncColorNote({
  editedPath,
  preContent,
  postContent,
  workspaceFiles,
  arm,
}) {
  if (arm === 'stock-edit-hook') {
    return '';
  }

  const preColors = extractExportedFunctionColors(preContent);
  const postColors = extractExportedFunctionColors(postContent);

  const newlyAsyncFns = [];
  for (const [fnName, pre] of preColors.entries()) {
    const post = postColors.get(fnName);
    if (!pre.isAsync && post?.isAsync) {
      newlyAsyncFns.push(fnName);
    }
  }

  if (newlyAsyncFns.length === 0) return '';

  if (arm === 'matched-trigger-async-prose-reminder') {
    return newlyAsyncFns
      .map(
        (fn) =>
          `[Modulator] Exported function '${fn}' transitioned from synchronous to async (now returns a Promise); audit all direct and barrel-re-exported callers across the repository for missing 'await' expressions and synchronous wrapper callers.`,
      )
      .join('\n');
  }

  if (arm === 'async-color-propagation-slice') {
    const blocks = [];
    for (const fn of newlyAsyncFns) {
      const hits = findUnawaitedAsyncCallSites(editedPath, fn, workspaceFiles);
      if (hits.length === 0) continue;
      const lines = hits.map(
        (h) => `  - ${h.filePath}:${h.line} ${h.hazard} (${h.callerDirective}): ${h.snippet}`,
      );
      blocks.push(
        `[Modulator async-color guard] Exported function '${fn}' became async (returns Promise); ${hits.length} un-awaited caller site(s) detected:\n${lines.join('\n')}`,
      );
    }
    return blocks.join('\n');
  }

  throw new Error(`Unknown async-color arm: ${arm}`);
}
