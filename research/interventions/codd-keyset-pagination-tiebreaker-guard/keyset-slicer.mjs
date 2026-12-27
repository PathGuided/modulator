// $0-LLM (<2ms) post-edit/write E.F. Codd relational total-order & cursor-seam slicer
// targeting onToolResult in src/adapters/pi/pi-hooks.mjs:1650-1740.

export const RE_TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__|spec)\/|(?:\.(?:test|unit|spec))\.[cm]?[jt]sx?$/i;

export const MATCHED_TRIGGER_PROSE_NOTE =
  '[modulator: keyset-pagination-tiebreaker] Ordering or paginating on a non-unique attribute without a unique tie-breaker can silently drop or duplicate tied records across page boundaries. Ensure ORDER BY / comparators include a unique primary-key tie-breaker and that cursor encoders, decoders, and lexicographic tuple seek predicates (< / > plus tie-breaker) agree on sort field and direction.';

export function resolveWorkspacePrimaryKeys(files) {
  // Returns { byTable: Map<tableName, { pk, path, line }>, allPks: Set<string>, streamPks: Map<string, { pk, path, line }> }
  const byTable = new Map();
  const allPks = new Set();
  const streamPks = new Map();

  for (const [path, raw] of Object.entries(files)) {
    if (RE_TEST_FILE.test(path) || !path.endsWith('.mjs')) continue;
    const lines = String(raw ?? '').split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const ln = lines[idx];
      const sqlMatch = ln.match(
        /CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)/i,
      );
      if (sqlMatch) {
        const table = sqlMatch[1];
        const colsBlob = sqlMatch[2];
        const colPk = colsBlob.match(/\b([A-Za-z0-9_]+)\s+[A-Za-z0-9_]+\s+PRIMARY\s+KEY\b/i);
        const tablePk = colsBlob.match(/PRIMARY\s+KEY\s*\(\s*([A-Za-z0-9_]+)\s*\)/i);
        const pk = colPk?.[1] ?? tablePk?.[1];
        if (pk) {
          byTable.set(table, { pk, path, line: idx + 1 });
          allPks.add(pk);
        }
      }
      const jsPkComment = ln.match(/@primaryKey\s+([A-Za-z0-9_$]+)/);
      if (jsPkComment) {
        const pk = jsPkComment[1];
        streamPks.set(pk, { pk, path, line: idx + 1 });
        allPks.add(pk);
      }
    }
  }
  return { byTable, allPks, streamPks };
}

function extractSortDetails(fileContent, pkInfo) {
  const src = String(fileContent ?? '');
  const lines = src.split('\n');

  // 1. Check SQL ORDER BY clauses
  for (let idx = 0; idx < lines.length; idx++) {
    const ln = lines[idx];
    if (!/\bORDER\s+BY\b/i.test(ln)) continue;
    const orderMatch = ln.match(/\bORDER\s+BY\s+([^"`?;\n]+?)(?:\s+LIMIT\b|["`;]|$)/i);
    if (!orderMatch) continue;
    const rawTerms = orderMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawTerms.length === 0) continue;

    const parsedTerms = rawTerms
      .map((term) => {
        const m = term.match(/^(?:[A-Za-z0-9_]+\.)?([A-Za-z0-9_]+)(?:\s+(ASC|DESC))?$/i);
        return m ? { col: m[1], dir: (m[2] || 'ASC').toUpperCase() } : null;
      })
      .filter(Boolean);
    if (parsedTerms.length === 0) continue;

    const tableMatch = src.match(/\bFROM\s+([A-Za-z0-9_]+)\b/i);
    const tableName = tableMatch?.[1] ?? null;
    const pkMeta = (tableName && pkInfo.byTable.get(tableName)) || [...pkInfo.byTable.values()][0] || null;
    const pkCol = pkMeta?.pk ?? 'id';

    const primary = parsedTerms[0];
    if (primary.col === pkCol || pkInfo.allPks.has(primary.col)) continue;

    const hasPkTiebreaker = parsedTerms.some((t) => t.col === pkCol || pkInfo.allPks.has(t.col));
    const hasTupleWhere =
      new RegExp(`\\b${primary.col}\\s*=\\s*\\?\\s+AND\\s+${pkCol}\\s*[<>]`, 'i').test(src) ||
      new RegExp(`\\(\\s*${primary.col}\\s*,\\s*${pkCol}\\s*\\)\\s*[<>]`, 'i').test(src);

    return {
      kind: 'sql',
      tableName,
      primaryCol: primary.col,
      primaryDir: primary.dir,
      pkCol,
      pkMeta,
      sortLine: idx + 1,
      sortSnippet: ln.trim(),
      hasPkTiebreaker,
      hasLocalTuplePredicate: hasTupleWhere,
    };
  }

  // 2. Check JS .sort((a, b) => ...) comparators
  for (let idx = 0; idx < lines.length; idx++) {
    const ln = lines[idx];
    if (!ln.includes('.sort(')) continue;
    const win = lines.slice(idx, Math.min(lines.length, idx + 8)).join('\n');
    const propSubDesc = win.match(/\b([A-Za-z0-9_$]+)\.([A-Za-z0-9_$]+)\s*-\s*([A-Za-z0-9_$]+)\.([A-Za-z0-9_$]+)/);
    let primaryCol = null;
    let primaryDir = 'ASC';
    if (propSubDesc && propSubDesc[2] === propSubDesc[4]) {
      primaryCol = propSubDesc[2];
      // Check parameter order .sort((a, b) => b.col - a.col) vs a.col - b.col
      const paramMatch = win.match(/\.sort\(\s*\(\s*([A-Za-z0-9_$]+)\s*,\s*([A-Za-z0-9_$]+)\s*\)/);
      if (paramMatch && propSubDesc[1] === paramMatch[2]) primaryDir = 'DESC';
      else primaryDir = 'ASC';
    } else {
      const cmpMatch = win.match(/\.([A-Za-z0-9_$]+)\s*[<>]\s*[A-Za-z0-9_$]+\.\1/);
      if (cmpMatch) primaryCol = cmpMatch[1];
    }
    if (!primaryCol) continue;

    const pkMeta = [...pkInfo.streamPks.values()][0] || [...pkInfo.byTable.values()][0] || null;
    const pkCol = pkMeta?.pk ?? 'id';
    if (primaryCol === pkCol || pkInfo.allPks.has(primaryCol)) continue;

    const hasPkTiebreaker = new RegExp(`\\.${pkCol}\\b`).test(win);
    const hasLocalTuplePredicate =
      new RegExp(`\\.${primaryCol}\\s*===?[\\s\\S]{0,60}\\.${pkCol}\\b`).test(src);

    return {
      kind: 'stream',
      tableName: null,
      primaryCol,
      primaryDir,
      pkCol,
      pkMeta,
      sortLine: idx + 1,
      sortSnippet: lines.slice(idx, Math.min(lines.length, idx + 4)).map((s) => s.trim()).join(' '),
      hasPkTiebreaker,
      hasLocalTuplePredicate,
    };
  }

  return null;
}

function findWorkspaceCursorModules(files, editedPath) {
  const codecs = [];
  const wiringCallers = [];

  for (const [path, raw] of Object.entries(files)) {
    if (path === editedPath || RE_TEST_FILE.test(path) || !path.endsWith('.mjs')) continue;
    if (path.endsWith('/index.mjs')) continue;
    const src = String(raw ?? '');
    const isCodec =
      /\bexport\s+function\s+(?:encode|decode|build|filterAfter)[A-Za-z0-9_$]*Cursor/i.test(src) ||
      (path.includes('pagination/') && /\bCursor\b/.test(src));
    if (isCodec) {
      const lines = src.split('\n');
      const endLine = Math.min(lines.length, 24);
      codecs.push({
        path,
        src,
        startLine: 1,
        endLine,
        snippet: lines
          .slice(0, endLine)
          .map((ln, i) => `L${i + 1}: ${ln}`)
          .join('\n'),
      });
    } else if (/\bencode[A-Za-z0-9_$]*Cursor\s*\(/.test(src)) {
      const lines = src.split('\n');
      const lineIdx = lines.findIndex((ln) => /\bencode[A-Za-z0-9_$]*Cursor\s*\(/.test(ln));
      wiringCallers.push({
        path,
        line: lineIdx + 1,
        lineText: lines[lineIdx]?.trim() ?? '',
      });
    }
  }
  return { codecs, wiringCallers };
}

export function detectKeysetPaginationTrigger(files, editedPath, prevContent, nextContent) {
  const t0 = performance.now();
  if (
    !editedPath ||
    RE_TEST_FILE.test(editedPath) ||
    !editedPath.endsWith('.mjs') ||
    prevContent === nextContent
  ) {
    return null;
  }

  const pkInfo = resolveWorkspacePrimaryKeys(files);
  const sortSpec = extractSortDetails(nextContent, pkInfo);
  if (!sortSpec) return null;

  const { codecs, wiringCallers } = findWorkspaceCursorModules(files, editedPath);
  const primaryCodec = codecs[0] ?? null;

  let codecMentionsSortCol = true;
  let codecMentionsPk = true;
  let codecHasTupleHelper = false;
  if (primaryCodec) {
    codecMentionsSortCol = new RegExp(`\\b${sortSpec.primaryCol}\\b`).test(primaryCodec.src);
    codecMentionsPk = new RegExp(`\\b${sortSpec.pkCol}\\b`).test(primaryCodec.src);
    codecHasTupleHelper =
      new RegExp(
        `\\b${sortSpec.primaryCol}\\s*(?:===?|=)[\\s\\S]{0,80}\\b${sortSpec.pkCol}\\s*[<>]`,
        'i',
      ).test(primaryCodec.src) ||
      new RegExp(`\\(\\s*${sortSpec.primaryCol}\\s*,\\s*${sortSpec.pkCol}\\s*\\)\\s*[<>]`, 'i').test(
        primaryCodec.src,
      );
  }

  const hasTupleSeekAnywhere = sortSpec.hasLocalTuplePredicate || codecHasTupleHelper;
  const isComplete =
    sortSpec.hasPkTiebreaker &&
    hasTupleSeekAnywhere &&
    codecMentionsSortCol &&
    codecMentionsPk;

  if (isComplete) return null;

  const dedupKey = `${editedPath}::${primaryCodec?.path ?? 'local'}::${sortSpec.primaryCol}:${sortSpec.primaryDir}`;
  const elapsedMs = performance.now() - t0;

  return {
    elapsedMs,
    dedupKey,
    editedPath,
    sortSpec,
    primaryCodec,
    wiringCallers,
    codecMentionsSortCol,
    codecMentionsPk,
  };
}

export function formatCoddKeysetSeamSlice(triggerHit) {
  const { editedPath, sortSpec, primaryCodec, wiringCallers } = triggerHit;
  const cmpOp = sortSpec.primaryDir === 'DESC' ? '<' : '>';
  const pkOrigin = sortSpec.pkMeta
    ? ` (unique key \`${sortSpec.pkCol}\` from ${sortSpec.pkMeta.path}:L${sortSpec.pkMeta.line})`
    : ` (unique key \`${sortSpec.pkCol}\`)`;

  const parts = [
    `[modulator: keyset-pagination-tiebreaker] Non-total keyset order or cross-file cursor seam drift detected on \`${sortSpec.primaryCol} ${sortSpec.primaryDir}\`${pkOrigin}:`,
    `- Edited sort in ${editedPath}:L${sortSpec.sortLine}: \`${sortSpec.sortSnippet}\``,
  ];

  if (primaryCodec) {
    parts.push(
      `- Workspace cursor seam (${primaryCodec.path}:L${primaryCodec.startLine}..L${primaryCodec.endLine}):\n${primaryCodec.snippet}`,
    );
  }
  if (wiringCallers.length > 0) {
    const wc = wiringCallers[0];
    parts.push(`- Multi-page caller wiring (${wc.path}:L${wc.line}): \`${wc.lineText}\``);
  }

  parts.push(
    `To preserve Codd total-order determinism across pages without dropping or duplicating tied \`${sortSpec.primaryCol}\` rows:`,
    `1. Include unique tie-breaker \`${sortSpec.pkCol} ASC\` in the sort (\`${sortSpec.primaryCol} ${sortSpec.primaryDir}, ${sortSpec.pkCol} ASC\`).`,
    `2. Encode/decode both \`{ ${sortSpec.primaryCol}, ${sortSpec.pkCol} }\` in the cursor module and seek with the matching lexicographic tuple predicate: \`(${sortSpec.primaryCol} ${cmpOp} ? OR (${sortSpec.primaryCol} = ? AND ${sortSpec.pkCol} > ?))\` (or equivalent stream comparator).`,
  );

  return parts.join('\n');
}
