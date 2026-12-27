/**
 * Clean Multi-Turn JSON Tool-Calling Runtime & $0-LLM (< 2ms) Codd Relational
 * Schema-Query Coupling Slice Detector for Study BW-1 (`codd-schema-query-coupling-guard`).
 *
 * Generalizes `src/adapters/schema-signals.mjs` (lines 109-235) and
 * `packs/stack/prisma/pack.json` (lines 11-36) into a repo-agnostic post-`edit`/`write`
 * hook in `src/adapters/pi/pi-hooks.mjs` (lines 1596-1635).
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';

const SOURCE_EXT_RE = /\.[cm]?[jt]s$/i;
const TEST_PATH_RE = /(?:^|\/)test\/|\.test\.[cm]?[jt]s$/i;

export function normalizePosix(p) {
  return posix.normalize(String(p ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, ''));
}

export function extractBalancedJsonValues(rawText) {
  const s = String(rawText ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch !== '{' && ch !== '[') {
      i += 1;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let parsedAt = -1;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        continue;
      }
      if (c === '{' || c === '[') depth += 1;
      else if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) {
          try {
            out.push(JSON.parse(s.slice(i, j + 1)));
            parsedAt = j + 1;
          } catch {
            parsedAt = -1;
          }
          break;
        }
      }
    }
    if (parsedAt > i) i = parsedAt;
    else i += 1;
  }
  return out;
}

export function parseJsonActionCalls(rawText, maxPerTurn = 3) {
  const vals = extractBalancedJsonValues(rawText);
  const calls = [];
  const collect = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach(collect);
      return;
    }
    const kind = typeof v.action === 'string' ? v.action : typeof v.tool === 'string' ? v.tool : null;
    if (kind) {
      calls.push({ ...v, action: kind });
      return;
    }
    if (Array.isArray(v.actions)) v.actions.forEach(collect);
    else if (Array.isArray(v.calls)) v.calls.forEach(collect);
  };
  vals.forEach(collect);
  return calls.slice(0, maxPerTurn);
}

function stripSqlComments(sql) {
  return String(sql ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '');
}

function splitTopLevelCommas(body) {
  const parts = [];
  let cur = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      cur += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === '(') {
      depth += 1;
      cur += c;
    } else if (c === ')') {
      depth = Math.max(0, depth - 1);
      cur += c;
    } else if (c === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseColumnClause(clause) {
  const trimmed = clause.trim();
  if (!trimmed) return null;
  if (/^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE\b|CHECK\b|CONSTRAINT\b)/i.test(trimmed)) {
    return { isTableConstraint: true, raw: trimmed };
  }
  const m = /^["'`]?([A-Za-z_][\w]*)["'`]?\s+([\s\S]+)$/.exec(trimmed);
  if (!m) return null;
  const colName = m[1].toLowerCase();
  const rest = m[2].trim();
  const notNull = /\bNOT\s+NULL\b/i.test(rest);
  const hasDefault = /\bDEFAULT\b/i.test(rest);
  const isPrimaryKey = /\bPRIMARY\s+KEY\b/i.test(rest);
  const checkMatch = /\bCHECK\s*\(([\s\S]+)\)/i.exec(rest);
  return {
    isTableConstraint: false,
    name: colName,
    raw: rest.replace(/\s+/g, ' '),
    notNull,
    hasDefault,
    isPrimaryKey,
    checkExpr: checkMatch ? checkMatch[1].replace(/\s+/g, ' ').trim() : null,
  };
}

/**
 * Parse `CREATE TABLE` (and `ALTER TABLE`) definitions from SQL or JS/TS DDL text in `< 1ms`.
 */
export function parseSqlTables(rawText) {
  const clean = stripSqlComments(rawText);
  const tables = new Map(); // tableNameLower -> { name, columns: Map, tableChecks: string[] }

  const headerRe = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?([A-Za-z_][\w]*)["'`]?\s*\(/gi;
  let m;
  while ((m = headerRe.exec(clean)) !== null) {
    const tableName = m[1].toLowerCase();
    const openIdx = m.index + m[0].length - 1;
    let depth = 0;
    let quote = null;
    let closeIdx = -1;
    for (let i = openIdx; i < clean.length; i++) {
      const c = clean[i];
      if (quote) {
        if (c === quote) quote = null;
        continue;
      }
      if (c === "'" || c === '"') {
        quote = c;
        continue;
      }
      if (c === '(') depth += 1;
      else if (c === ')') {
        depth -= 1;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx < 0) continue;
    const body = clean.slice(openIdx + 1, closeIdx);
    const columns = new Map();
    const tableChecks = [];
    for (const part of splitTopLevelCommas(body)) {
      const parsed = parseColumnClause(part);
      if (!parsed) continue;
      if (parsed.isTableConstraint) {
        if (/\bCHECK\s*\(/i.test(parsed.raw)) {
          tableChecks.push(parsed.raw.replace(/\s+/g, ' ').trim());
        }
      } else {
        columns.set(parsed.name, parsed);
      }
    }
    tables.set(tableName, { name: tableName, columns, tableChecks });
  }

  // Support `ALTER TABLE <t> ADD [COLUMN] ...`, `RENAME COLUMN a TO b`, `DROP COLUMN a`
  const alterRe = /\bALTER\s+TABLE\s+["'`]?([A-Za-z_][\w]*)["'`]?\s+([^;`"\n]+)/gi;
  let am;
  while ((am = alterRe.exec(clean)) !== null) {
    const tName = am[1].toLowerCase();
    const action = am[2].trim();
    if (!tables.has(tName)) {
      tables.set(tName, { name: tName, columns: new Map(), tableChecks: [] });
    }
    const tbl = tables.get(tName);
    const addM = /^ADD\s+(?:COLUMN\s+)?([\s\S]+)$/i.exec(action);
    if (addM) {
      const parsed = parseColumnClause(addM[1]);
      if (parsed && !parsed.isTableConstraint) tbl.columns.set(parsed.name, parsed);
      continue;
    }
    const renM = /^RENAME\s+(?:COLUMN\s+)?["'`]?([A-Za-z_][\w]*)["'`]?\s+TO\s+["'`]?([A-Za-z_][\w]*)["'`]?/i.exec(
      action,
    );
    if (renM) {
      const oldCol = renM[1].toLowerCase();
      const newCol = renM[2].toLowerCase();
      const prev = tbl.columns.get(oldCol);
      tbl.columns.delete(oldCol);
      tbl.columns.set(
        newCol,
        prev
          ? { ...prev, name: newCol }
          : { isTableConstraint: false, name: newCol, raw: 'TEXT', notNull: false, hasDefault: false, isPrimaryKey: false, checkExpr: null },
      );
      continue;
    }
    const dropM = /^DROP\s+(?:COLUMN\s+)?["'`]?([A-Za-z_][\w]*)["'`]?/i.exec(action);
    if (dropM) {
      tbl.columns.delete(dropM[1].toLowerCase());
    }
  }

  return tables;
}

export function diffSqlSchemaTables(prevText, nextText) {
  if (!/\b(?:CREATE|ALTER)\s+TABLE\b/i.test(`${prevText ?? ''}\n${nextText ?? ''}`)) {
    return [];
  }
  const prevTables = parseSqlTables(prevText);
  const nextTables = parseSqlTables(nextText);
  const diffs = [];

  for (const [tableName, nextTbl] of nextTables.entries()) {
    const prevTbl = prevTables.get(tableName);
    if (!prevTbl) continue;

    const addedRequiredCols = [];
    const removedCols = [];
    const tightenedCheckCols = [];

    for (const [colName, nextCol] of nextTbl.columns.entries()) {
      const prevCol = prevTbl.columns.get(colName);
      const isRequiredNoDefault = nextCol.notNull && !nextCol.hasDefault && !nextCol.isPrimaryKey;
      if (!prevCol) {
        if (isRequiredNoDefault) addedRequiredCols.push(colName);
      } else {
        const wasRequiredNoDefault = prevCol.notNull && !prevCol.hasDefault && !prevCol.isPrimaryKey;
        if (isRequiredNoDefault && !wasRequiredNoDefault) {
          addedRequiredCols.push(colName);
        }
        if (nextCol.checkExpr && nextCol.checkExpr !== prevCol.checkExpr) {
          tightenedCheckCols.push(colName);
        }
      }
    }

    for (const colName of prevTbl.columns.keys()) {
      if (!nextTbl.columns.has(colName)) {
        removedCols.push(colName);
      }
    }

    const tableChecksChanged =
      JSON.stringify(prevTbl.tableChecks) !== JSON.stringify(nextTbl.tableChecks) &&
      nextTbl.tableChecks.length > 0;

    if (
      addedRequiredCols.length > 0 ||
      removedCols.length > 0 ||
      tightenedCheckCols.length > 0 ||
      tableChecksChanged
    ) {
      diffs.push({
        table: tableName,
        addedRequiredCols,
        removedCols,
        tightenedCheckCols,
        tableChecksChanged,
        diffKey: `${tableName}:+${addedRequiredCols.join(',')}:-${removedCols.join(',')}:chk=${tightenedCheckCols.join(',')}/${tableChecksChanged}`,
      });
    }
  }

  return diffs;
}

function extractRelativeImports(fromFile, source) {
  const code = String(source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const targets = [];
  for (const m of code.matchAll(
    /(?:^|\n)[ \t]*(?:import|export)[ \t]+(?:[\s\S]*?[ \t]+from[ \t]+)?['"](\.[^'"]+)['"]/g,
  )) {
    targets.push(normalizePosix(posix.join(posix.dirname(fromFile), m[1].trim())));
  }
  return targets;
}

function lineNumberAt(text, index) {
  return String(text ?? '').slice(0, Math.max(0, index)).split('\n').length;
}

function findRemovedColumnProjection(source, colName) {
  const paramNames = new Set(['input', 'req', 'request', 'params', 'options', 'opts', 'payload']);
  for (const pm of String(source ?? '').matchAll(/\bfunction\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)/g)) {
    for (const p of pm[1].split(',').map((s) => s.trim().split(/\s*=/)[0].trim())) {
      if (/^[A-Za-z_$][\w$]*$/.test(p)) paramNames.add(p);
    }
  }
  const lines = String(source ?? '').split('\n');
  const dotRe = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*\\.\\s*${colName}\\b`);
  const destructureRe = new RegExp(`\\{[^}\\n]*\\b${colName}\\b[^}\\n]*\\}\\s*=\\s*([A-Za-z_$][\\w$]*)`);
  const bracketRe = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*\\[\\s*['"\`]${colName}['"\`]\\s*\\]`);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln || ln.startsWith('//') || ln.startsWith('*')) continue;
    const dm = dotRe.exec(ln);
    if (dm && !paramNames.has(dm[1])) return { line: i + 1, snippet: ln.slice(0, 90) };
    const dsm = destructureRe.exec(ln);
    if (dsm && !paramNames.has(dsm[1])) return { line: i + 1, snippet: ln.slice(0, 90) };
    const bm = bracketRe.exec(ln);
    if (bm && !paramNames.has(bm[1])) return { line: i + 1, snippet: ln.slice(0, 90) };
  }
  return null;
}

function collectWorkspaceStringConstants(filesMap) {
  const constMap = new Map(); // 'TABLES.SHIPMENTS' or 'SHIPMENTS_TABLE' -> 'shipments'
  for (const [p, src] of filesMap.entries()) {
    if (!SOURCE_EXT_RE.test(p) || TEST_PATH_RE.test(p)) continue;
    for (const m of src.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*['"]([A-Za-z_][\w]*)['"]/g)) {
      constMap.set(m[1], m[2].toLowerCase());
    }
    for (const om of src.matchAll(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:Object\.freeze\s*\(\s*)?\{([\s\S]*?)\}/g,
    )) {
      const objName = om[1];
      const body = om[2];
      for (const kv of body.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*['"]([A-Za-z_][\w]*)['"]/g)) {
        constMap.set(`${objName}.${kv[1]}`, kv[2].toLowerCase());
      }
    }
  }
  return constMap;
}

function resolveInterpolatedTableNames(source, constMap) {
  if (!source.includes('${')) return source;
  return source.replace(/\$\{\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\}/g, (full, expr) =>
    constMap.has(expr) ? constMap.get(expr) : full,
  );
}

/**
 * $0-LLM (< 2ms) Codd Relational Schema-Query Coupling Detector:
 * Scans untouched workspace files (resolving both literal SQL table names and `${TABLES.X}`
 * constant interpolations) for:
 *   (a) `INSERT INTO <table>` writers omitting newly required `NOT NULL` columns or writing removed columns,
 *   (b) Direct SQL queries on `<table>` referencing removed/renamed columns,
 *   (c) `SELECT * FROM <table>` query modules + 1-hop downstream `row.<removedCol>` projectors.
 */
export function detectCoddSchemaQueryCoupling(prevText, nextText, editedPath, filesMap) {
  const tableDiffs = diffSqlSchemaTables(prevText, nextText);
  if (tableDiffs.length === 0) {
    return { triggered: false, diffKey: null, findings: [], sliceNote: null };
  }

  const constMap = collectWorkspaceStringConstants(filesMap);

  // Build reverse 1-hop importer map: targetFile -> [importerFile, ...]
  const importersOf = new Map();
  for (const [p, src] of filesMap.entries()) {
    if (!SOURCE_EXT_RE.test(p) || TEST_PATH_RE.test(p)) continue;
    for (const target of extractRelativeImports(p, src)) {
      if (!filesMap.has(target)) continue;
      if (!importersOf.has(target)) importersOf.set(target, []);
      importersOf.get(target).push(p);
    }
  }

  const findings = [];
  const diffKeys = [];

  for (const d of tableDiffs) {
    diffKeys.push(d.diffKey);
    const tbl = d.table;
    const insertRe = new RegExp(
      `\\bINSERT\\s+(?:OR\\s+\\w+\\s+)?INTO\\s+["'\`]?${tbl}["'\`]?\\s*(?:\\(([\\s\\S]*?)\\))?\\s*(?:VALUES|SELECT)\\b`,
      'gi',
    );
    const selectStarRe = new RegExp(
      `\\bSELECT\\s+(?:[A-Za-z_]\\w*\\.\\*|\\*)\\s+FROM\\s+["'\`]?${tbl}["'\`]?\\b`,
      'gi',
    );
    const touchesTableSqlRe = new RegExp(
      `\\b(?:FROM|JOIN|UPDATE)\\s+["'\`]?${tbl}["'\`]?\\b`,
      'i',
    );

    for (const [p, rawSrc] of [...filesMap.entries()].sort()) {
      if (p === editedPath || TEST_PATH_RE.test(p) || p === 'package.json') continue;
      const src = resolveInterpolatedTableNames(rawSrc, constMap);

      // 1. Check `INSERT INTO <table>` statements
      let im;
      insertRe.lastIndex = 0;
      while ((im = insertRe.exec(src)) !== null) {
        const line = lineNumberAt(src, im.index);
        const rawColList = im[1];
        if (typeof rawColList === 'string') {
          const cols = rawColList
            .split(',')
            .map((c) => c.trim().replace(/^["'`]|["'`]$/g, '').toLowerCase())
            .filter(Boolean);
          const colSet = new Set(cols);
          const missingReq = d.addedRequiredCols.filter((c) => !colSet.has(c));
          const staleRemoved = d.removedCols.filter((c) => colSet.has(c));
          if (missingReq.length > 0) {
            findings.push(
              `- [Unupdated INSERT Writer] ${p}:L${line}: \`INSERT INTO ${tbl} (${cols.join(', ')})\` omits required NOT NULL column(s) [${missingReq.join(', ')}]`,
            );
          }
          if (staleRemoved.length > 0) {
            findings.push(
              `- [Stale INSERT Column] ${p}:L${line}: \`INSERT INTO ${tbl} (${cols.join(', ')})\` writes removed column(s) [${staleRemoved.join(', ')}]`,
            );
          }
          if (
            missingReq.length === 0 &&
            staleRemoved.length === 0 &&
            (d.tightenedCheckCols.length > 0 || d.tableChecksChanged)
          ) {
            findings.push(
              `- [CHECK-Coupled INSERT Writer] ${p}:L${line}: verify \`INSERT INTO ${tbl}\` values satisfy updated CHECK constraint`,
            );
          }
        } else if (d.addedRequiredCols.length > 0 || d.removedCols.length > 0) {
          findings.push(
            `- [Positional INSERT Writer] ${p}:L${line}: positional \`INSERT INTO ${tbl} VALUES (...)\` affected by schema column change`,
          );
        }
      }

      // 2. Check direct SQL column references to `removedCols`
      if (d.removedCols.length > 0 && touchesTableSqlRe.test(src)) {
        const lines = src.split('\n');
        for (const oldCol of d.removedCols) {
          const wordRe = new RegExp(`\\b${oldCol}\\b`, 'i');
          for (let i = 0; i < lines.length; i++) {
            const ln = lines[i].trim();
            if (!ln || ln.startsWith('//') || ln.startsWith('--')) continue;
            if (/^\s*INSERT\s+/i.test(ln)) continue;
            if (wordRe.test(ln)) {
              findings.push(
                `- [Stale SQL Query/Projection] ${p}:L${i + 1}: \`${ln.slice(0, 85)}\` still references removed column \`${oldCol}\``,
              );
              break;
            }
          }
        }
      }

      // 3. Check `SELECT * FROM <table>` + 1-hop downstream `row.<removedCol>` projectors
      if (d.removedCols.length > 0) {
        selectStarRe.lastIndex = 0;
        const sm = selectStarRe.exec(src);
        if (sm) {
          const qLine = lineNumberAt(src, sm.index);
          const candidateConsumers = [p, ...(importersOf.get(p) ?? [])];
          for (const oldCol of d.removedCols) {
            for (const consumerFile of candidateConsumers) {
              const proj = findRemovedColumnProjection(filesMap.get(consumerFile) ?? '', oldCol);
              if (proj) {
                const hopDesc =
                  consumerFile === p
                    ? `${p}:L${proj.line}`
                    : `${p}:L${qLine} (\`SELECT * FROM ${tbl}\`) -> ${consumerFile}:L${proj.line}`;
                findings.push(
                  `- [SELECT * Downstream Projection] ${hopDesc}: \`${proj.snippet}\` reads removed column \`.${oldCol}\` (undefined)`,
                );
              }
            }
          }
        }
      }
    }
  }

  const uniqueFindings = [...new Set(findings)].slice(0, 6);
  const diffKey = diffKeys.join('|');
  const sliceNote =
    uniqueFindings.length > 0
      ? [
          `[modulator: schema-query-coupling] Schema edit on '${editedPath}' leaves coupled workspace SQL writers/readers out of sync:`,
          ...uniqueFindings,
          'Inspect and update coupled writers/queries/projectors before finishing.',
        ].join('\n')
      : null;

  return {
    triggered: true,
    diffKey,
    findings: uniqueFindings,
    sliceNote,
  };
}

export const SHIPPED_SCHEMA_SIGNAL_PROSE =
  'This edit modifies database table schema definitions or constraints. Check whether added NOT NULL columns, renamed/removed columns, or altered constraints affect all INSERT writers, SELECT queries, and row consumers across the repository.';

export function buildPostEditSchemaModulatorNote({ arm, editedPath, prevText, nextText, filesMap, state }) {
  if (arm === 'stock-edit-hook') return null;
  if (state.deliveries >= 4) return null;

  const det = detectCoddSchemaQueryCoupling(prevText, nextText, editedPath, filesMap);
  if (!det.triggered) return null;

  const dedupKey = `${editedPath}::${det.diffKey}`;
  if (state.seenKeys.has(dedupKey)) return null;

  if (arm === 'shipped-schema-signal-prose') {
    state.seenKeys.add(dedupKey);
    state.deliveries += 1;
    return SHIPPED_SCHEMA_SIGNAL_PROSE;
  }

  if (arm === 'codd-schema-query-coupling-slice') {
    if (!det.sliceNote) return null;
    state.seenKeys.add(dedupKey);
    state.deliveries += 1;
    return det.sliceNote;
  }

  throw new Error(`Unknown Study BW-1 arm: ${arm}`);
}

export function runBw1WorkspaceCommand(filesMap, rawCommand, { timeoutMs = 3500 } = {}) {
  const cmd = String(rawCommand ?? '').trim();
  const pkg = JSON.parse(filesMap.get('package.json') ?? '{}');
  const scripts = pkg.scripts ?? {};

  let resolved = cmd;
  if (cmd === 'npm test' || cmd === 'npm t' || cmd === 'npm run test') {
    if (!scripts.test) return { exitCode: 1, output: 'npm ERR! Missing script: "test"' };
    resolved = scripts.test;
  } else {
    const npmRun = /^npm\s+run\s+([A-Za-z0-9_:.-]+)$/.exec(cmd);
    if (npmRun) {
      if (!Object.hasOwn(scripts, npmRun[1])) {
        return {
          exitCode: 1,
          output: `npm ERR! Missing script "${npmRun[1]}". Available scripts: ${Object.keys(scripts).join(', ')}`,
        };
      }
      resolved = scripts[npmRun[1]];
    }
  }

  const nodeM = /^node\s+(.+)$/.exec(resolved);
  if (!nodeM) {
    return {
      exitCode: 1,
      output: `Unsupported command "${cmd}". Use \`npm test\`, \`node <test-file>.mjs\`, or \`node -e "..."\`.`,
    };
  }

  const argStr = nodeM[1].trim();
  const args = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < argStr.length; i++) {
    const c = argStr[i];
    if (quote) {
      if (c === '\\' && i + 1 < argStr.length && argStr[i + 1] === quote) {
        cur += quote;
        i += 1;
      } else if (c === quote) {
        quote = null;
      } else {
        cur += c;
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (/\s/.test(c)) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += c;
    }
  }
  if (cur.length > 0) args.push(cur);

  if (args.some((a) => a.includes('..') && !a.includes('import('))) {
    return { exitCode: 1, output: 'Parent directory traversal outside checkout is disallowed.' };
  }
  const finalArgs = args.includes('--no-warnings') ? args : ['--no-warnings', ...args];

  const dir = mkdtempSync(join(tmpdir(), 'modulator-bw1-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, finalArgs, {
      cwd: dir,
      env: {},
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      exitCode: res.status ?? 1,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2400) || 'OK (exit 0)',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const BW1_JSON_TOOL_SPEC = `You are implementing a feature in a 13-file Node.js v24 ESM repository backed by built-in \`node:sqlite\` (\`DatabaseSync\`).
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 3 tool calls (no XML tags). Supported tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "grep_files", "pattern": "textOrRegex"}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "write_file", "path": "src/...", "content": "full file content"}\`
- \`{"action": "run_tests"}\` (runs \`npm test\`)
- \`{"action": "run_command", "command": "node -e \\"...\\""}\` (runs a \`node\` verification script)
- \`{"action": "finish"}\` (completes the task; do not modify \`package.json\` or \`test/unit.test.mjs\`)`;

export function stepBw1JsonActions({ arm, filesMap, state, actionCalls }) {
  let finished = false;
  let readCalls = 0;
  let grepCalls = 0;
  let editCalls = 0;
  let testRuns = 0;
  const results = [];

  for (const tc of actionCalls.slice(0, 3)) {
    const kind = tc.action;
    if (kind === 'list_files') {
      const files = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`);
      results.push({ action: 'list_files', ok: true, files });
    } else if (kind === 'read_file') {
      readCalls += 1;
      const p = normalizePosix(tc.path || '');
      if (!filesMap.has(p)) {
        results.push({ action: 'read_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.start ?? 1, 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 119, Number.parseInt(tc.end ?? s + 119, 10) || s + 119));
        results.push({
          action: 'read_file',
          path: p,
          ok: true,
          lines: `${s}-${e}`,
          totalLines: allLines.length,
          content: allLines.slice(s - 1, e).join('\n'),
        });
      }
    } else if (kind === 'grep_files') {
      grepCalls += 1;
      const pat = String(tc.pattern ?? tc.query ?? '').trim();
      const hits = [];
      if (pat) {
        let rx = null;
        try {
          rx = new RegExp(pat, 'i');
        } catch {
          rx = null;
        }
        for (const [p, content] of [...filesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            const matched = rx ? rx.test(lines[i]) : lines[i].includes(pat);
            if (matched) {
              hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
              if (hits.length >= 25) break;
            }
          }
          if (hits.length >= 25) break;
        }
      }
      results.push({ action: 'grep_files', pattern: pat, ok: true, matches: hits });
    } else if (kind === 'edit_file' || kind === 'write_file') {
      const p = normalizePosix(tc.path || '');
      const prevText = filesMap.get(p) ?? '';
      let editOk = false;
      let nextText = prevText;

      if (kind === 'edit_file') {
        const oldText = typeof tc.oldText === 'string' ? tc.oldText : null;
        const newText = typeof tc.newText === 'string' ? tc.newText : null;
        if (!filesMap.has(p)) {
          results.push({ action: 'edit_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
        } else if (oldText === null || newText === null) {
          results.push({ action: 'edit_file', path: p, ok: false, error: 'Provide string "oldText" and "newText".' });
        } else {
          const idx = prevText.indexOf(oldText);
          if (idx < 0) {
            results.push({ action: 'edit_file', path: p, ok: false, error: `Target oldText not found in '${p}'.` });
          } else if (prevText.indexOf(oldText, idx + 1) >= 0) {
            results.push({
              action: 'edit_file',
              path: p,
              ok: false,
              error: `Target oldText matched multiple locations in '${p}'; include more surrounding lines.`,
            });
          } else {
            nextText = prevText.slice(0, idx) + newText + prevText.slice(idx + oldText.length);
            filesMap.set(p, nextText);
            editCalls += 1;
            editOk = true;
          }
        }
      } else {
        const content = typeof tc.content === 'string' ? tc.content : null;
        if (!p || content === null) {
          results.push({ action: 'write_file', path: p, ok: false, error: 'Provide "path" and string "content".' });
        } else {
          nextText = content;
          filesMap.set(p, nextText);
          editCalls += 1;
          editOk = true;
        }
      }

      if (editOk) {
        const modulatorNote = buildPostEditSchemaModulatorNote({
          arm,
          editedPath: p,
          prevText,
          nextText,
          filesMap,
          state,
        });
        results.push({
          action: kind,
          path: p,
          ok: true,
          message: `${kind === 'edit_file' ? 'Edited' : 'Wrote'} '${p}' successfully.`,
          ...(modulatorNote ? { modulatorNote } : {}),
        });
      }
    } else if (kind === 'run_tests' || kind === 'run_command') {
      testRuns += 1;
      const cmd = kind === 'run_tests' ? 'npm test' : String(tc.command ?? '').trim();
      const res = runBw1WorkspaceCommand(filesMap, cmd);
      results.push({
        action: kind,
        ...(kind === 'run_command' ? { command: cmd } : {}),
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'finish') {
      finished = true;
      results.push({ action: 'finish', ok: true, message: 'Build finished.' });
      break;
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown action '${kind}'.` });
    }
  }

  return {
    finished,
    readCalls,
    grepCalls,
    editCalls,
    testRuns,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
