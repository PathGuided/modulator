// Study 15: Post-Callback Continuation, Buffered Flush Replay & Multi-Resource Rollback Audit
// QuickJS-safe, zero LLM calls, zero benchmark-specific identifiers or paths.
// Operates strictly as a pre-F0 1-bullet first-green candidate or $0 isolated-reviewer audit block
// (0 mandatory builder finish-refusal holds).

import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

export const GENERAL_POST_CALLBACK_LENS =
  'Post-callback state-escape check: Before approving middleware, buffered-writer, or transaction-wrapper changes, verify what escapes to or remains active in surrounding state after the inner callback returns. Specifically check (1) sequential sibling routes vs nested depth limits, (2) buffered flushes replayed on commit and suppressed on discard with a downstream flush-count test, and (3) caught inner errors rolling back all transaction resources before returning the error status.';

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$/i;

/**
 * Parse a unified git diff into per-file `{ path, isTest, added, removed, raw }` entries.
 */
export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    // Fallback for plain code snippet without git diff headers
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '', raw }];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = header[2];
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      raw: chunk,
    });
  }
  return files;
}

/**
 * Strip line comments, block comments, and string literals so comments/strings mentioning
 * flushing, siblings, or rollback NEVER satisfy executable test evidence checks.
 */
export function stripCommentsAndStrings(code) {
  const src = String(code || '');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }
    // Line comment // ...
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    // Python/Shell/Ruby line comment # ... (avoid Rust #[test] attributes)
    if (ch === '#' && next !== '[') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    // Triple-quoted Python string """...""" or '''...'''
    if ((ch === '"' || ch === "'") && src[i + 1] === ch && src[i + 2] === ch) {
      const q = ch;
      i += 3;
      while (i < n && !(src[i] === q && src[i + 1] === q && src[i + 2] === q)) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 3;
      out += ' "" ';
      continue;
    }
    // Single/double/backtick string literals
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') i += 2;
        else {
          if (src[i] === '\n') out += '\n';
          i += 1;
        }
      }
      i += 1;
      out += ' "" ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

// ============================================================================
// Sub-hazard 1: Sequential Sibling vs Nested Continuation Scope
// ============================================================================

const CONTINUATION_CALL_RE =
  /\b(?:ServeHTTP\s*\([^)]*,\s*next\b|next\.ServeHTTP\s*\(|Compile\s*\(\s*next\b|[A-Za-z0-9_]+\s*\([^)]*,\s*(?:next|call_next)\b\)|call_next\s*\(|chain\.doFilter\s*\(|nextHandler\s*\(|invokeNext\s*\()/;

const CONTINUATION_DEPTH_STATE_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Route|Frame)?\s*\(|[A-Za-z0-9_.]*(?:subroute|route|nest|nesting|handler|middleware|error)Depth\s*(?:\+\+|--|\+=|-=)|(?:enter|exit|push|pop)(?:Subroute|RouteScope|NestedRoute|MiddlewareDepth)\s*\()/i;

function hasSiblingAndNestedContinuationTests(testFiles) {
  let hasSiblingDepthTest = false;
  let hasNestedDepthTest = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanName = String(blk.name || '');
      const cleanCode = stripCommentsAndStrings(blk.body);
      const combined = `${cleanName}\n${cleanCode}`.replace(/([a-z])([A-Z])/g, '$1 $2');
      const mentionsDepthOrLimit = /\b(?:depth|subroute|nest|limit|maxDepth|maxSubrouteDepth|max_depth)\b/i.test(combined);
      if (!mentionsDepthOrLimit) continue;

      const hasAssertion = /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|!=|==)\b/.test(cleanCode);
      if (!hasAssertion) continue;

      if (/\b(?:sibling|sequential|consecutive|adjacent|sideBySide|twoSiblings)\b/i.test(combined)) {
        hasSiblingDepthTest = true;
      }
      if (/\b(?:nested|nesting|innerSubroute|deepSubroute|recursiveRoute)\b/i.test(combined)) {
        hasNestedDepthTest = true;
      }
    }
  }
  return hasSiblingDepthTest && hasNestedDepthTest;
}

function checkSiblingContinuationHazard(prodFiles, testFiles) {
  const matchedFiles = [];
  for (const pf of prodFiles) {
    const cleanProd = stripCommentsAndStrings(pf.added);
    if (CONTINUATION_CALL_RE.test(cleanProd) && CONTINUATION_DEPTH_STATE_RE.test(cleanProd)) {
      matchedFiles.push(pf.path);
    }
  }
  if (matchedFiles.length === 0) return null;
  if (hasSiblingAndNestedContinuationTests(testFiles)) return null;

  return {
    hazard: 'sibling_vs_nested_continuation',
    files: matchedFiles,
    bullet:
      `[post-callback-continuation:sibling_vs_nested_continuation] ${matchedFiles.slice(0, 2).join(', ')} tracks nesting/subroute depth across a middleware continuation (\`next\` / deferred exit), but tests do not pair a sequential-sibling case (2 siblings at depth limit 1 -> allowed) with a nested case (2 nested -> rejected). Verify that depth decrements before entering a sequential sibling rather than waiting for the outer continuation to unwind.`,
  };
}

// ============================================================================
// Sub-hazard 2: Buffered Wrapper Dropping Side-Channel Flush/Stream Operations
// ============================================================================

const BUFFERED_WRITER_STATE_RE =
  /\b(?:buffered|bufferLimit|bufferedLimit|bytes\.Buffer|stagedBody|pendingChunks|bufferedChunks|committed)\b/;

const RESPONSE_OR_STREAM_WRITER_RE =
  /\b(?:WriteHeader|ResponseWriter|writeHead|sendHeaders|commitResponse|commitHeaders|flushTo|writeResponse)\b/;

const FLUSH_METHOD_DEF_RE =
  /(?:\bfunc\s*\([^)]*\)\s*Flush[A-Za-z0-9_]*\s*\(|\b(?:async\s+)?flush\s*\([^)]*\)\s*(?::\s*[^{]+)?\{|\bdef\s+flush\s*\(\s*self\b|\bpublic\s+(?:void|boolean|error)\s+flush\s*\()/;

const FLUSH_TEST_ASSERT_RE =
  /\b(?:assert|require|expect|if\b|t\.Error|t\.Fatal)[^\n;]{0,160}\b(?:flushed|flushCount|flushes|flushCalls|didFlush|downstreamFlush|replayedFlush)\b|\b(?:flushed|flushCount|flushes|flushCalls|didFlush|downstreamFlush|replayedFlush)\b[^\n;]{0,80}(?:==|!=|>=|>|\.toBe|\.toEqual)/i;

function hasExecutableFlushAssertion(testFiles) {
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      // Strip comments & strings FIRST so a comment mentioning flushing NEVER clears this check!
      const cleanCode = stripCommentsAndStrings(blk.body);
      if (FLUSH_TEST_ASSERT_RE.test(cleanCode)) return true;
    }
  }
  return false;
}

function checkBufferedFlushHazard(prodFiles, testFiles) {
  const matchedFiles = [];
  for (const pf of prodFiles) {
    const cleanProd = stripCommentsAndStrings(pf.added);
    if (
      BUFFERED_WRITER_STATE_RE.test(cleanProd) &&
      RESPONSE_OR_STREAM_WRITER_RE.test(cleanProd) &&
      FLUSH_METHOD_DEF_RE.test(cleanProd)
    ) {
      matchedFiles.push(pf.path);
    }
  }
  if (matchedFiles.length === 0) return null;
  if (hasExecutableFlushAssertion(testFiles)) return null;

  return {
    hazard: 'buffered_flush_replay',
    files: matchedFiles,
    bullet:
      `[post-callback-continuation:buffered_flush_replay] ${matchedFiles.slice(0, 2).join(', ')} implements \`Flush\` on a buffered response/stream wrapper, but executable test assertions do not verify a downstream flush counter after commit (comments mentioning flushing do not count). Verify that pending flushes are recorded and replayed to the downstream writer on commit and suppressed on abort/reject.`,
  };
}

// ============================================================================
// Sub-hazard 3: Caught Inner Exception Across Multi-Resource Transaction Wrapper
// ============================================================================

const ATOMIC_WRAPPER_RE =
  /\b(?:transaction\.atomic|atomic_aliases|[a-z0-9_]*_atomic\s*\(|withTransaction|beginTransaction|@Transactional|savepoint|set_rollback)\b/;

const DEFERRED_ERROR_OR_ROLLBACK_MARKER_RE =
  /\b(?:first_enforced_[a-z0-9_]*exc|deferred_exc|pending_db_exc|recorded_exc|enforced_exc|mark_rollback|rollback_only|set_rollback\s*\([^)]*True)\b/i;

const INNER_CATCH_RE = /\b(?:try\s*[:{]|except\b|catch\s*\()/;

const POST_CALL_ZERO_PERSIST_ASSERT_RE =
  /(?:\.count\s*\(\s*\)\s*(?:==\s*0|,\s*0\b)|\blen\s*\([^)]*(?:rows|records|items|objects|entries|all\(\))[^)]*\)\s*(?:==\s*0|,\s*0\b)|toHaveLength\s*\(\s*0\s*\)|\b(?:persisted|committedRows|rowCount|savedCount)\b[^\n;]{0,40}(?:==\s*0|toBe\s*\(\s*0\s*\)))/i;

const ERROR_STATUS_ASSERT_RE =
  /\b(?:status_code|statusCode|status)\b[^\n;]{0,40}(?:==|toBe|toEqual|assertEqual|,\s*)\s*(?:4\d\d|5\d\d)\b|(?:assertEqual|expect)\s*\([^)]*(?:status_code|statusCode|status)[^)]*,\s*(?:4\d\d|5\d\d)\b/;

function hasCaughtErrorRollbackTest(testFiles) {
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body);
      if (
        INNER_CATCH_RE.test(cleanCode) &&
        POST_CALL_ZERO_PERSIST_ASSERT_RE.test(cleanCode) &&
        ERROR_STATUS_ASSERT_RE.test(cleanCode)
      ) {
        return true;
      }
    }
  }
  return false;
}

function checkCaughtErrorRollbackHazard(prodFiles, testFiles) {
  const matchedFiles = [];
  for (const pf of prodFiles) {
    const cleanProd = stripCommentsAndStrings(pf.added);
    if (ATOMIC_WRAPPER_RE.test(cleanProd) && DEFERRED_ERROR_OR_ROLLBACK_MARKER_RE.test(cleanProd)) {
      // If production code explicitly rethrows the stored error INSIDE an atomic context stack
      // (and tests verify caught-error rollback), it clears. Otherwise flag when the test gap exists.
      matchedFiles.push(pf.path);
    }
  }
  // Also allow cross-file pattern within the same patch: one prod file wraps callbacks in atomic
  // transactions while another sets a per-connection rollback/deferred-exception flag.
  if (matchedFiles.length === 0) {
    const atomicFiles = prodFiles.filter((pf) => ATOMIC_WRAPPER_RE.test(stripCommentsAndStrings(pf.added)));
    const markerFiles = prodFiles.filter((pf) => DEFERRED_ERROR_OR_ROLLBACK_MARKER_RE.test(stripCommentsAndStrings(pf.added)));
    if (atomicFiles.length > 0 && markerFiles.length > 0) {
      matchedFiles.push(atomicFiles[0].path);
      if (markerFiles[0].path !== atomicFiles[0].path) matchedFiles.push(markerFiles[0].path);
    }
  }

  if (matchedFiles.length === 0) return null;
  if (hasCaughtErrorRollbackTest(testFiles)) return null;

  return {
    hazard: 'caught_error_multi_resource_rollback',
    files: matchedFiles,
    bullet:
      `[post-callback-continuation:caught_error_multi_resource_rollback] ${matchedFiles.slice(0, 2).join(', ')} pairs a transactional/\`atomic\` wrapper with a deferred error or per-connection rollback marker, but tests do not pair a callback that writes to resource A and catches an enforced error on resource B with assertions on BOTH the error response status AND zero persisted rows on resource A. Verify that caught inner errors cannot let earlier transactions commit before the outer wrapper turns the response into an error.`,
  };
}

/**
 * Main $0 detector for Study 15.
 * Accepts `{ patchText }` OR `{ prodFiles: [{ path, added }], testFiles: [{ path, added }] }`.
 */
export function detectPostCallbackEscape({ patchText = '', prodFiles = null, testFiles = null } = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  const findings = [];
  const h1 = checkSiblingContinuationHazard(prod, tests);
  if (h1) findings.push(h1);
  const h2 = checkBufferedFlushHazard(prod, tests);
  if (h2) findings.push(h2);
  const h3 = checkCaughtErrorRollbackHazard(prod, tests);
  if (h3) findings.push(h3);

  return {
    triggered: findings.length > 0,
    hazards: findings.map((f) => f.hazard),
    findings,
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
