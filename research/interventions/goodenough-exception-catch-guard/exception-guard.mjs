// $0-LLM (<2ms) Goodenough (1975) & Liskov-Wing (1994) Exception-Contract Post-Edit Guard
// Completes Pillar 4 of the post-edit interface-contract radar in src/adapters/pi/pi-hooks.mjs (lines 1560-1615)
// alongside signature/arity (#507), return-object record width (#541), and sync->async function color (#550).

const BUILTIN_VALIDATION_ERRORS = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'URIError',
]);

function resolveRelativePath(rel, fromFile) {
  if (!rel.startsWith('.')) return rel;
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
  const parts = `${dir}/${rel}`.split('/');
  const out = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function collectWorkspaceErrorClassCodes(workspaceFiles) {
  const classToCode = new Map();
  for (const src of Object.values(workspaceFiles)) {
    const classRx = /\bclass\s+([A-Za-z0-9_$]+)\s+extends\s+[A-Za-z0-9_$]+\s*\{([\s\S]*?)\n\}/g;
    for (const m of String(src ?? '').matchAll(classRx)) {
      const clsName = m[1];
      const body = m[2];
      const codeM = /\bthis\.code\s*=\s*(['"`])([^'"`]+)\1/.exec(body);
      if (codeM) classToCode.set(clsName, codeM[2]);
    }
  }
  return classToCode;
}

function extractBalancedBlock(text, openBraceIdx) {
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(openBraceIdx, i + 1);
    }
  }
  return text.slice(openBraceIdx);
}

export function extractExportedExceptionProfiles(sourceText, classToCode = new Map()) {
  const profiles = new Map();
  const src = String(sourceText ?? '');
  const fnRx =
    /export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{|export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/g;

  for (const m of src.matchAll(fnRx)) {
    const fnName = m[1] || m[2];
    const braceIdx = m.index + m[0].lastIndexOf('{');
    const body = extractBalancedBlock(src, braceIdx);

    const thrownClasses = new Set();
    const errorCodes = new Set();
    for (const tm of body.matchAll(/\bthrow\s+new\s+([A-Za-z0-9_$]+)\s*\(/g)) {
      const cls = tm[1];
      if (!BUILTIN_VALIDATION_ERRORS.has(cls)) {
        thrownClasses.add(cls);
        if (classToCode.has(cls)) errorCodes.add(classToCode.get(cls));
      }
    }
    for (const cm of body.matchAll(/\bcode\s*[:=]\s*(['"`])([A-Z0-9_]+)\1/g)) {
      errorCodes.add(cm[2]);
    }

    const returnsNullOrFalse = /\breturn\s+(?:null|false|undefined)\s*;/.test(body);
    profiles.set(fnName, {
      fnName,
      thrownClasses: [...thrownClasses].sort(),
      errorCodes: [...errorCodes].sort(),
      returnsNullOrFalse,
    });
  }
  return profiles;
}

function findTransitiveCallers(editedPath, fnName, workspaceFiles) {
  // 1. Direct exports + 1-hop barrel aliases (`export { fnName as alias } from ...` or `export * from ...`)
  const providerSymbols = new Map(); // modulePath -> Set<exportedSymbolName>
  providerSymbols.set(editedPath, new Set([fnName]));

  for (const [p, raw] of Object.entries(workspaceFiles)) {
    if (!p.endsWith('.mjs') || p === editedPath) continue;
    const src = String(raw ?? '');
    for (const m of src.matchAll(/export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveRelativePath(m[2], p);
      if (target !== editedPath) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && sm[1] === fnName) {
          if (!providerSymbols.has(p)) providerSymbols.set(p, new Set());
          providerSymbols.get(p).add(sm[2] || sm[1]);
        }
      }
    }
    for (const m of src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveRelativePath(m[1], p);
      if (target === editedPath) {
        if (!providerSymbols.has(p)) providerSymbols.set(p, new Set());
        providerSymbols.get(p).add(fnName);
      }
    }
  }

  // 2. Locate all non-test consumer files importing any providerSymbol
  const callers = [];
  for (const [p, raw] of Object.entries(workspaceFiles).sort()) {
    if (!p.endsWith('.mjs') || p === editedPath) continue;
    if (p.startsWith('tests/') || p.endsWith('.test.mjs') || p.endsWith('.unit.mjs')) continue;
    const src = String(raw ?? '');
    const localAliases = new Set();

    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveRelativePath(m[2], p);
      const exportedSet = providerSymbols.get(target);
      if (!exportedSet) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && exportedSet.has(sm[1])) {
          localAliases.add(sm[2] || sm[1]);
        }
      }
    }

    if (localAliases.size > 0) {
      callers.push({ path: p, localNames: [...localAliases], source: src });
    }
  }
  return callers;
}

function findTrySpans(source) {
  const spans = [];
  const tryRx = /\btry\s*\{/g;
  for (const m of source.matchAll(tryRx)) {
    const openIdx = m.index + m[0].lastIndexOf('{');
    const block = extractBalancedBlock(source, openIdx);
    spans.push([openIdx, openIdx + block.length]);
  }
  return spans;
}

function indexToLine(source, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

export function detectExceptionContractHazards({
  editedPath,
  prevContent,
  nextContent,
  workspaceFiles,
}) {
  if (!editedPath || !editedPath.endsWith('.mjs') || editedPath.startsWith('tests/')) {
    return null;
  }
  const classToCode = collectWorkspaceErrorClassCodes(workspaceFiles);
  const preMap = extractExportedExceptionProfiles(prevContent, classToCode);
  const postMap = extractExportedExceptionProfiles(nextContent, classToCode);

  for (const [fnName, post] of postMap.entries()) {
    const pre = preMap.get(fnName);
    if (!pre) continue;

    const droppedClasses = pre.thrownClasses.filter((c) => !post.thrownClasses.includes(c));
    const addedClasses = post.thrownClasses.filter((c) => !pre.thrownClasses.includes(c));
    const droppedCodes = pre.errorCodes.filter((c) => !post.errorCodes.includes(c));
    const addedCodes = post.errorCodes.filter((c) => !pre.errorCodes.includes(c));

    const isModeA =
      (droppedClasses.length > 0 && addedClasses.length > 0) ||
      (droppedCodes.length > 0 && addedCodes.length > 0);
    const isModeB =
      !isModeA &&
      addedClasses.length > 0 &&
      pre.thrownClasses.length === 0 &&
      pre.returnsNullOrFalse &&
      !post.returnsNullOrFalse;

    if (!isModeA && !isModeB) continue;

    const callers = findTransitiveCallers(editedPath, fnName, workspaceFiles);
    const staleSites = [];

    if (isModeA) {
      for (const caller of callers) {
        const lines = caller.source.split(/\r?\n/);
        const mentionsAdded =
          addedClasses.some((c) => caller.source.includes(c)) ||
          addedCodes.some((c) => caller.source.includes(c));
        if (mentionsAdded) continue;

        for (let idx = 0; idx < lines.length; idx++) {
          const ln = lines[idx];
          const matchesDroppedClass = droppedClasses.some(
            (c) => ln.includes(`instanceof ${c}`) || ln.includes(`.name === '${c}'`) || ln.includes(`.name === "${c}"`),
          );
          const matchesDroppedCode = droppedCodes.some(
            (code) => ln.includes(`'${code}'`) || ln.includes(`"${code}"`),
          );
          if (matchesDroppedClass || matchesDroppedCode) {
            staleSites.push({
              path: caller.path,
              line: idx + 1,
              localAlias: caller.localNames[0],
              snippet: ln.trim(),
            });
          }
        }
      }
    } else if (isModeB) {
      for (const caller of callers) {
        const trySpans = findTrySpans(caller.source);
        const lines = caller.source.split(/\r?\n/);
        for (const localFn of caller.localNames) {
          const callRx = new RegExp(`\\b${localFn}\\s*\\(`, 'g');
          for (const cm of caller.source.matchAll(callRx)) {
            const insideTry = trySpans.some(([s, e]) => cm.index >= s && cm.index <= e);
            if (insideTry) continue;
            const callLine = indexToLine(caller.source, cm.index);
            const windowText = lines
              .slice(Math.max(0, callLine - 1), Math.min(lines.length, callLine + 3))
              .map((s) => s.trim())
              .filter(Boolean)
              .join(' ');
            staleSites.push({
              path: caller.path,
              line: callLine,
              localAlias: localFn,
              snippet: windowText.slice(0, 120),
            });
          }
        }
      }
    }

    if (staleSites.length === 0) continue;

    const transitionLabel = isModeA
      ? `thrown error contract changed (${[...droppedClasses, ...droppedCodes].join('/')} -> ${[...addedClasses, ...addedCodes].join('/')})`
      : `failure contract changed from returning null/false to throwing ${addedClasses.join('/')}`;

    const dedupKey = `${editedPath}:${fnName}:${addedClasses.join(',')}:${staleSites.map((s) => `${s.path}:${s.line}`).join(',')}`;

    return {
      mode: isModeA ? 'error_class_code_drift' : 'nullable_to_throw_drift',
      editedPath,
      fnName,
      droppedClasses,
      addedClasses,
      droppedCodes,
      addedCodes,
      transitionLabel,
      staleSites,
      dedupKey,
    };
  }

  return null;
}

export function buildExceptionContractNote({
  editedPath,
  prevContent,
  nextContent,
  workspaceFiles,
  arm,
  seenKeys,
  deliveriesCount,
}) {
  if (arm === 'stock-edit-hook' || (deliveriesCount ?? 0) >= 4) return null;

  const hazard = detectExceptionContractHazards({
    editedPath,
    prevContent,
    nextContent,
    workspaceFiles,
  });
  if (!hazard) return null;
  if (seenKeys && seenKeys.has(hazard.dedupKey)) return null;

  if (arm === 'matched-trigger-exception-prose-reminder') {
    return {
      key: hazard.dedupKey,
      staleCount: hazard.staleSites.length,
      text: `[Modulator] Exported \`${hazard.fnName}\` in \`${editedPath}\` changed its exception contract (${hazard.transitionLabel}). Audit repository callers and \`try/catch\` error handlers across the workspace so callers do not miss or crash on the new exception.`,
    };
  }

  if (arm === 'goodenough-exception-boundary-slice') {
    const header =
      hazard.mode === 'error_class_code_drift'
        ? `[Modulator: Exception-Boundary Drift] \`${hazard.fnName}\` (${editedPath}) ${hazard.transitionLabel}, leaving ${hazard.staleSites.length} untouched catch filter(s) matching the removed error discriminant:`
        : `[Modulator: Uncaught Nullable->Throw Transition] \`${hazard.fnName}\` (${editedPath}) ${hazard.transitionLabel}, leaving ${hazard.staleSites.length} un-try/catched caller(s) still branching on null/false:`;

    const siteLines = hazard.staleSites
      .slice(0, 8)
      .map((s) => `  - ${s.path}:${s.line} (via \`${s.localAlias}\`): ${s.snippet}`);

    return {
      key: hazard.dedupKey,
      staleCount: hazard.staleSites.length,
      text: [header, ...siteLines].join('\n'),
    };
  }

  return null;
}
