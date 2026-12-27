// Study 2 ($0-LLM, < 2ms) Jim Gray (1976) Async `await` Check-Then-Act (TOCTOU) &
// Read-Modify-Write Lost-Update Slicer for `onToolResult` post-`edit`/`write`
// (`src/adapters/pi/pi-hooks.mjs`, lines 1650-1740).

import { extname, posix } from 'node:path';

export const ARMS = [
  'stock-edit-hook',
  'matched-trigger-async-atomicity-prose',
  'gray-toctou-atomic-primitive-slice',
];

export const MAX_DELIVERIES_PER_SESSION = 4;

const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|fixtures?)\/|\.(?:test|spec|unit)\.[A-Za-z0-9]+$/i;

const ATOMIC_METHOD_RE =
  /(?:Atomically|Atomic\b|CompareAndSwap|Cas\b|IfUnused|IfUnclaimed|IfSufficient|IfAvailable|IfWithin|IfMatch|IfVersion|IfActive|Conditionally|TryClaim|TryReserve|TryAcquire|TryDebit|TryConsume|TryRedeem|WithVersion|ExpectedVersion|IncrementAtomically|DecrementAtomically)/i;

const LOCK_WRAPPER_RE =
  /\b(?:withKeyLock|withLock|runExclusive|withKeyMutex|inTransaction|withTransaction|inImmediateTransaction|serializeByKey|executeLocked)\s*\(/g;

const PRIMITIVE_DECL_NAME_RE =
  /(?:Atomically|Atomic\b|CompareAndSwap|Cas\b|IfUnused|IfUnclaimed|IfSufficient|IfAvailable|IfWithin|IfMatch|IfVersion|IfActive|Conditionally|TryClaim|TryReserve|TryAcquire|TryDebit|TryConsume|TryRedeem|WithVersion|withKeyLock|withLock|runExclusive|withKeyMutex|inImmediateTransaction|withTransaction)/i;

const IGNORED_STORE_SYMS = new Set([
  'Math', 'JSON', 'Object', 'Array', 'Number', 'String', 'Date', 'Promise', 'Reflect',
  'console', 'headers', 'searchParams', 'params', 'query', 'URL', 'URLSearchParams', 'RegExp',
]);

function normalizePosix(p) {
  return posix.normalize(String(p ?? '').trim().replace(/\\/g, '/')).replace(/^(\.\/)+/, '');
}

function indexToLine(text, idx) {
  let ln = 1;
  for (let i = 0; i < idx && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) ln += 1;
  }
  return ln;
}

function findMatchingDelimiter(text, openIdx, openCh, closeCh) {
  let depth = 0;
  let quote = null;
  let esc = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Extract top-level and class-method `async` function bodies in `source`.
 */
export function extractAsyncFunctions(source) {
  const src = String(source ?? '');
  const fns = [];
  const patterns = [
    /\basync\s+function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*async\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{/g,
    /(?:^|[;\n{]\s*)async\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm,
  ];
  const seenBraceStarts = new Set();

  for (const rx of patterns) {
    for (const m of src.matchAll(rx)) {
      const fnName = m[1];
      if (!fnName || fnName === 'function') continue;
      const braceOpen = m.index + m[0].lastIndexOf('{');
      if (seenBraceStarts.has(braceOpen)) continue;
      const braceClose = findMatchingDelimiter(src, braceOpen, '{', '}');
      if (braceClose < 0) continue;
      seenBraceStarts.add(braceOpen);
      fns.push({
        fnName,
        braceOpen,
        braceClose,
        startLine: indexToLine(src, m.index),
        body: src.slice(braceOpen, braceClose + 1),
      });
    }
  }
  return fns.sort((a, b) => a.braceOpen - b.braceOpen);
}

function collectLockSpansInBody(fnBody) {
  const spans = [];
  for (const m of fnBody.matchAll(LOCK_WRAPPER_RE)) {
    const openParen = m.index + m[0].lastIndexOf('(');
    const closeParen = findMatchingDelimiter(fnBody, openParen, '(', ')');
    if (closeParen > openParen) {
      spans.push({ start: openParen, end: closeParen });
    }
  }
  return spans;
}

function isProtectedBySameLockSpan(lockSpans, readOffset, writeOffset) {
  return lockSpans.some((sp) => readOffset >= sp.start && writeOffset <= sp.end);
}

function extractKeyedReadsInBody(fnBody) {
  const reads = [];
  const methodReadRx =
    /\b(?:await\s+)?(?:this\.)?([A-Za-z_$][\w$]*)\.((?:get|find|fetch|load|read|has|peek|lookup|select)[A-Za-z0-9_$]*)\s*\(/g;
  for (const m of fnBody.matchAll(methodReadRx)) {
    const storeSym = m[1];
    const methodName = m[2];
    if (IGNORED_STORE_SYMS.has(storeSym)) continue;
    const openParen = m.index + m[0].lastIndexOf('(');
    const closeParen = findMatchingDelimiter(fnBody, openParen, '(', ')');
    const endOffset = closeParen > openParen ? closeParen + 1 : m.index + m[0].length;
    reads.push({
      storeSym,
      methodName,
      startOffset: m.index,
      endOffset,
      isAwaited: /^\s*await\b/.test(m[0]),
    });
  }

  // Direct node:sqlite `db.prepare('SELECT ...').get(...)`
  const sqlReadRx =
    /\b(?:this\.)?([A-Za-z_$][\w$]*)\.prepare\s*\(\s*(['"`])\s*SELECT\b[\s\S]*?\2\s*\)\.(?:get|all)\s*\(/gi;
  for (const m of fnBody.matchAll(sqlReadRx)) {
    const openParen = m.index + m[0].lastIndexOf('(');
    const closeParen = findMatchingDelimiter(fnBody, openParen, '(', ')');
    reads.push({
      storeSym: m[1],
      methodName: 'prepare(SELECT)',
      startOffset: m.index,
      endOffset: closeParen > openParen ? closeParen + 1 : m.index + m[0].length,
      isAwaited: false,
    });
  }
  return reads;
}

function extractNonCasWritesInBody(fnBody) {
  const writes = [];
  const methodWriteRx =
    /\b(?:await\s+)?(?:this\.)?([A-Za-z_$][\w$]*)\.((?:set|save|update|put|write|mark|store|overwrite|replace|record|persist|insert)[A-Za-z0-9_$]*)\s*\(/g;
  for (const m of fnBody.matchAll(methodWriteRx)) {
    const storeSym = m[1];
    const methodName = m[2];
    if (IGNORED_STORE_SYMS.has(storeSym)) continue;
    if (ATOMIC_METHOD_RE.test(methodName)) continue;
    writes.push({
      storeSym,
      methodName,
      startOffset: m.index,
      isAwaited: /^\s*await\b/.test(m[0]),
    });
  }

  // Direct node:sqlite `db.prepare('UPDATE tbl SET col = ? WHERE id = ?').run(...)` without conditional guard
  const sqlUpdateRx =
    /\b(?:this\.)?([A-Za-z_$][\w$]*)\.prepare\s*\(\s*(['"`])\s*(UPDATE\s+[A-Za-z_][\w]*\s+SET\s+[\s\S]*?)\2\s*\)\.run\s*\(/gi;
  for (const m of fnBody.matchAll(sqlUpdateRx)) {
    const sql = m[3];
    // Exclude atomic conditional updates (`WHERE id = ? AND balance >= ?` or `WHERE ... version = ?` or `AND status =`)
    if (/\bWHERE\b[\s\S]*?\bAND\b/i.test(sql)) continue;
    writes.push({
      storeSym: m[1],
      methodName: 'prepare(UPDATE)',
      startOffset: m.index,
      isAwaited: false,
    });
  }
  return writes;
}

function resolveRelativeModule(fromRel, spec, filesObj) {
  if (!spec.startsWith('.')) return null;
  const dir = fromRel.includes('/') ? fromRel.slice(0, fromRel.lastIndexOf('/')) : '';
  const base = normalizePosix(dir ? `${dir}/${spec}` : spec);
  for (const cand of [base, `${base}.mjs`, `${base}.js`, `${base}.ts`, `${base}/index.mjs`, `${base}/index.js`]) {
    if (Object.hasOwn(filesObj, cand)) return cand;
  }
  return null;
}

/**
 * Scan untouched collaborator and concurrency/infra modules in the workspace for
 * atomic CAS/conditional-update or per-key lock/transaction primitive signatures.
 */
export function discoverWorkspaceAtomicPrimitives(filesObj, editedPath, fnBody) {
  const editedSrc = filesObj[editedPath] ?? '';
  const importedModules = new Set();
  for (const m of editedSrc.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g)) {
    const hit = resolveRelativeModule(editedPath, m[1], filesObj);
    if (hit) importedModules.add(hit);
  }

  const candidateFiles = [
    ...importedModules,
    ...Object.keys(filesObj)
      .filter(
        (p) =>
          p !== editedPath &&
          !TEST_PATH_RE.test(p) &&
          JS_EXTS.has(extname(p).toLowerCase()) &&
          !importedModules.has(p),
      )
      .sort(),
  ];

  const primitives = [];
  const seenKey = new Set();

  for (const rel of candidateFiles) {
    const src = String(filesObj[rel] ?? '');
    if (!src) continue;
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

      let name = null;
      const fnM = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)/.exec(trimmed);
      if (fnM) {
        name = fnM[1];
      } else {
        const methM = /^(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/.exec(trimmed);
        if (methM && !['if', 'for', 'while', 'switch', 'catch', 'constructor'].includes(methM[1])) {
          name = methM[1];
        }
      }
      if (!name || !PRIMITIVE_DECL_NAME_RE.test(name)) continue;

      // Only surface primitives NOT already invoked inside `fnBody`
      if (new RegExp(`\\b${name}\\s*\\(`).test(fnBody)) continue;

      const k = `${rel}::${name}`;
      if (seenKey.has(k)) continue;
      seenKey.add(k);

      const sig = trimmed.replace(/\s*\{\s*$/, '').slice(0, 120);
      primitives.push({
        file: rel,
        line: i + 1,
        name,
        signature: sig,
        isImportedInEdited: importedModules.has(rel),
      });
    }
  }

  // Prioritize imported modules first, then domain repo/store atomic modules, then infra/mutex helpers
  primitives.sort((a, b) => {
    if (a.isImportedInEdited !== b.isImportedInEdited) {
      return Number(b.isImportedInEdited) - Number(a.isImportedInEdited);
    }
    const aRepo = a.file.includes('/repos/') || a.file.includes('/stores/') ? 1 : 0;
    const bRepo = b.file.includes('/repos/') || b.file.includes('/stores/') ? 1 : 0;
    return bRepo - aRepo;
  });
  return primitives.slice(0, 4);
}

/**
 * Detect unlocked async `Read/Check -> await -> Non-CAS Stale-Write` TOCTOU / lost-update
 * hazards in `nextContent` of `rawEditedPath` (`< 2ms`, `$0-LLM`).
 */
export function detectAsyncToctouInterleaving(filesObj, rawEditedPath, nextContent) {
  const editedPath = normalizePosix(rawEditedPath);
  if (!editedPath || TEST_PATH_RE.test(editedPath) || !JS_EXTS.has(extname(editedPath).toLowerCase())) {
    return [];
  }
  const src = String(nextContent ?? '');
  if (!src.includes('async') || !src.includes('await')) return [];

  const lines = src.split('\n');
  const lineSnippet = (ln) => (lines[ln - 1] ?? '').trim().slice(0, 130);
  const asyncFns = extractAsyncFunctions(src);
  const findings = [];

  for (const fn of asyncFns) {
    // Nested async callbacks inside `withKeyLock(key, async () => { ... })` are themselves
    // extracted by `extractAsyncFunctions`! Check if `fn.braceOpen` is immediately inside a lock call in `src`.
    const prefixBeforeFn = src.slice(Math.max(0, fn.braceOpen - 180), fn.braceOpen);
    if (
      /\b(?:withKeyLock|withLock|runExclusive|withKeyMutex|inTransaction|withTransaction|inImmediateTransaction|serializeByKey|executeLocked)\s*\([\s\S]*$/.test(
        prefixBeforeFn,
      )
    ) {
      continue;
    }

    const lockSpans = collectLockSpansInBody(fn.body);
    const reads = extractKeyedReadsInBody(fn.body);
    const writes = extractNonCasWritesInBody(fn.body);
    if (reads.length === 0 || writes.length === 0) continue;

    for (const r of reads) {
      const matchingWrite = writes.find(
        (w) =>
          w.storeSym === r.storeSym &&
          w.startOffset > r.endOffset &&
          !isProtectedBySameLockSpan(lockSpans, r.startOffset, w.startOffset),
      );
      if (!matchingWrite) continue;

      const between = fn.body.slice(r.endOffset, matchingWrite.startOffset);
      const midAwaitMatch = /\bawait\b/.exec(between);
      const hasInterleavingSuspension =
        Boolean(midAwaitMatch) || (r.isAwaited && matchingWrite.isAwaited);
      if (!hasInterleavingSuspension) continue;

      const primitives = discoverWorkspaceAtomicPrimitives(
        { ...filesObj, [editedPath]: src },
        editedPath,
        fn.body,
      );
      if (primitives.length === 0) continue;

      const readAbsIdx = fn.braceOpen + r.startOffset;
      const writeAbsIdx = fn.braceOpen + matchingWrite.startOffset;
      const awaitAbsIdx = midAwaitMatch
        ? fn.braceOpen + r.endOffset + midAwaitMatch.index
        : r.isAwaited
          ? readAbsIdx
          : writeAbsIdx;

      const readLine = indexToLine(src, readAbsIdx);
      const awaitLine = indexToLine(src, awaitAbsIdx);
      const writeLine = indexToLine(src, writeAbsIdx);

      const dedupKey = `${editedPath}::${fn.fnName}::${r.storeSym}`;
      const proseText =
        `[modulator: async-atomicity-reminder] Unlocked async read/check followed by await before state write detected in ${editedPath}. ` +
        `Remember that await yields the Node.js event loop to concurrent in-flight requests; use atomic compare-and-swap / conditional updates or per-key locking rather than check-then-act across await.`;

      const primLines = primitives.map((p) => `  - ${p.file}:L${p.line}: ${p.signature}`);
      const sliceText = [
        `[modulator: async-toctou-lost-update] Unlocked async Read/Check -> await -> Stale-Write interleaving in ${editedPath} (${fn.fnName}):`,
        `  Read/Check : L${readLine}: ${lineSnippet(readLine)}`,
        `  Suspension : L${awaitLine}: ${lineSnippet(awaitLine)}`,
        `  Stale Write: L${writeLine}: ${lineSnippet(writeLine)}`,
        `Under concurrent Promise.all requests on the same key, multiple coroutines pass L${readLine} before L${writeLine} commits (double-spend / lost update). Untouched workspace atomic / per-key lock primitives available:`,
        ...primLines,
      ].join('\n');

      findings.push({
        dedupKey,
        editedPath,
        fnName: fn.fnName,
        storeSym: r.storeSym,
        readLine,
        awaitLine,
        writeLine,
        primitives,
        proseText,
        sliceText,
      });
      break;
    }
  }

  return findings;
}

export function buildPostEditToctouHookNote({
  arm,
  filesObj,
  editedPath,
  nextContent,
  seenKeys,
  deliveriesSoFar,
}) {
  if (!ARMS.includes(arm)) throw new Error(`Unknown arm: ${arm}`);
  if (arm === 'stock-edit-hook' || deliveriesSoFar >= MAX_DELIVERIES_PER_SESSION) {
    return null;
  }
  const findings = detectAsyncToctouInterleaving(filesObj, editedPath, nextContent);
  const fresh = findings.find((f) => !seenKeys.has(f.dedupKey));
  if (!fresh) return null;

  seenKeys.add(fresh.dedupKey);
  return {
    dedupKey: fresh.dedupKey,
    finding: fresh,
    noteText:
      arm === 'matched-trigger-async-atomicity-prose' ? fresh.proseText : fresh.sliceText,
  };
}
