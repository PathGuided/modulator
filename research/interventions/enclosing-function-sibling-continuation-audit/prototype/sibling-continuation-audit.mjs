// Study 20: Enclosing-Function Sibling Continuation Scope Audit
// Standalone, QuickJS-safe, zero LLM calls, zero benchmark/task identifiers or paths.
// Refines Study 15 (#981) by:
//  1) Dropping unrelated flush & multi-resource rollback sub-rules (eliminating false alarms
//     on passing response writers and transactional middleware),
//  2) Inspecting the FULL enclosing function body (via `cwd` on disk, `fileContents`, or
//     unified-diff hunk context + headers) so an unchanged continuation handoff
//     (e.g. `Compile(next)`, `next(...)`, `call_next(...)`) adjacent to newly added deferred
//     exit or depth state is caught even when no secondary handler file exists,
//  3) Detecting intra-patch asymmetry when a dry-run/explain/trace walker exits depth
//     synchronously before siblings while the live continuation path defers exit, and
//  4) Requiring executable (comment/string-stripped) discriminating test coverage pairing
//     a legal sequential sibling at depth limit 1 with a true nested breach and unwind check.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$/i;

/**
 * Parse a unified git diff into per-file records preserving both `+` lines AND
 * per-hunk unchanged context + `@@ ... @@` function headers.
 */
export function parseUnifiedPatchWithHunks(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [
      {
        path: 'diff.txt',
        isTest: false,
        added: raw,
        removed: '',
        hunks: [
          {
            oldStart: 1,
            oldCount: 0,
            newStart: 1,
            newCount: raw.split(/\r?\n/).length,
            header: '',
            added: raw,
            contextAndAdded: raw,
          },
        ],
        raw,
      },
    ];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = header[2];
    const addedLines = [];
    const removedLines = [];
    const hunks = [];
    let currentHunk = null;

    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      const hunkMatch = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/.exec(line);
      if (hunkMatch) {
        if (currentHunk) hunks.push(currentHunk);
        currentHunk = {
          oldStart: Number(hunkMatch[1]),
          oldCount: hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]),
          newStart: Number(hunkMatch[3]),
          newCount: hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]),
          header: hunkMatch[5].trim(),
          addedArr: [],
          addedLineNumbers: [],
          ctxAddArr: [],
        };
        continue;
      }
      if (!currentHunk) continue;
      if (line.startsWith('+')) {
        const text = line.slice(1);
        addedLines.push(text);
        currentHunk.addedLineNumbers.push(currentHunk.newStart + currentHunk.ctxAddArr.length);
        currentHunk.addedArr.push(text);
        currentHunk.ctxAddArr.push(text);
      } else if (line.startsWith('-')) {
        removedLines.push(line.slice(1));
      } else if (line.startsWith(' ')) {
        currentHunk.ctxAddArr.push(line.slice(1));
      }
    }
    if (currentHunk) hunks.push(currentHunk);

    files.push({
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      hunks: hunks.map((h) => ({
        oldStart: h.oldStart,
        oldCount: h.oldCount,
        newStart: h.newStart,
        newCount: h.newCount,
        header: h.header,
        addedLineNumbers: h.addedLineNumbers,
        added: h.addedArr.join('\n'),
        contextAndAdded: h.ctxAddArr.join('\n'),
      })),
      raw: chunk,
    });
  }
  return files;
}

/**
 * Strip line comments, block comments, and string literals so comments/strings mentioning
 * siblings, depth, or nesting NEVER satisfy executable test evidence checks.
 */
export function stripCommentsAndStrings(code) {
  const src = String(code || '');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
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
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '#' && next !== '[') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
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
// Enclosing Function Extraction (Disk / File Map / Unified Diff Hunk Context)
// ============================================================================

const BRACE_FUNC_START_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:public|private|protected|internal|static|final|override|async|pub(?:\([^)]*\))?|\s)*(?:func\s*(?:\([^)]*\)\s*)?[A-Za-z_][A-Za-z0-9_]*|function\s*\*?\s*[A-Za-z_][A-Za-z0-9_]*|fn\s+[A-Za-z_][A-Za-z0-9_]*|(?:async\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{)/;

const PY_FUNC_START_RE = /^(\s*)(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/;

// A hunk can span several methods, and one method can contain several hunks.
// Associate additions with their post-image lines before deduplicating functions.
function additionsWithin(ranges, start, end) {
  return ranges.flatMap((range) => {
    if (range.start > end || range.end < start) return [];
    if (!range.addedLineNumbers) return [range.added];
    return range.added.split('\n').filter((_, i) => {
      const line = range.addedLineNumbers[i];
      return line >= start && line <= end;
    });
  }).join('\n');
}

function extractPythonEnclosingFunctions(source, hunkRanges) {
  const lines = source.split(/\r?\n/);
  const seen = new Set();
  const bodies = [];

  for (const range of hunkRanges) {
    const startIdx = Math.max(0, Math.min(lines.length - 1, range.start - 1));
    const endIdx = Math.max(startIdx, Math.min(lines.length - 1, range.end - 1));

    // Find enclosing def scanning upwards from startIdx, plus any defs defined inside the hunk range
    const candidateDefLines = new Set();
    let probeIndent = Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
      if (lines[i].trim()) {
        const ind = lines[i].match(/^(\s*)/)[1].length;
        if (ind < probeIndent) probeIndent = ind;
      }
      if (PY_FUNC_START_RE.test(lines[i])) candidateDefLines.add(i);
    }
    for (let i = startIdx; i >= 0; i--) {
      const m = PY_FUNC_START_RE.exec(lines[i]);
      if (m && m[1].length <= probeIndent) {
        candidateDefLines.add(i);
        break;
      }
    }

    for (const defLine of candidateDefLines) {
      if (seen.has(defLine)) continue;
      seen.add(defLine);
      const baseIndent = (lines[defLine].match(/^(\s*)/) || ['', ''])[1].length;
      let finish = defLine + 1;
      while (finish < lines.length) {
        const ln = lines[finish];
        if (ln.trim() && !ln.trim().startsWith('#')) {
          const ind = ln.match(/^(\s*)/)[1].length;
          if (ind <= baseIndent) break;
        }
        finish += 1;
      }
      bodies.push({
        startLine: defLine + 1,
        endLine: finish,
        body: lines.slice(defLine, finish).join('\n'),
        addedInRange: additionsWithin(hunkRanges, defLine + 1, finish),
      });
    }
  }
  return bodies;
}

function extractBraceEnclosingFunctions(source, hunkRanges) {
  const lines = source.split(/\r?\n/);
  // Build top-level / method function spans by scanning line-by-line with brace depth
  const funcs = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!BRACE_FUNC_START_RE.test(ln)) continue;
    // Skip control statements that look like `if (...) {` or `for (...) {` or `switch (...) {`
    if (/^\s*(?:if|else\s+if|for|while|switch|catch|match|loop|synchronized)\b/.test(ln)) continue;
    let braceIdx = i;
    let opened = false;
    let depth = 0;
    let j = i;
    for (; j < lines.length; j++) {
      const stripped = stripCommentsAndStrings(lines[j]);
      for (const ch of stripped) {
        if (ch === '{') {
          depth += 1;
          opened = true;
        } else if (ch === '}') {
          depth -= 1;
        }
      }
      if (!opened && j - i > 6) break;
      if (opened && depth <= 0) {
        braceIdx = j;
        break;
      }
    }
    if (opened && braceIdx >= i) {
      funcs.push({ startLine: i + 1, endLine: braceIdx + 1, body: lines.slice(i, braceIdx + 1).join('\n') });
    }
  }

  return funcs
    .filter((f) => hunkRanges.some((range) => f.startLine <= range.end && f.endLine >= range.start))
    .map((f) => ({ ...f, addedInRange: additionsWithin(hunkRanges, f.startLine, f.endLine) }));
}

function getModifiedFunctionContexts(prodFile, { cwd = null, fileContents = null } = {}) {
  const hunkRanges = (prodFile.hunks || []).map((h) => ({
    start: h.newStart,
    end: h.newStart + Math.max(1, h.newCount) - 1,
    oldCount: h.oldCount,
    added: h.added,
    addedLineNumbers: h.addedLineNumbers,
    header: h.header,
    contextAndAdded: h.contextAndAdded,
  }));

  let fullSource = null;
  if (fileContents && typeof fileContents[prodFile.path] === 'string') {
    fullSource = fileContents[prodFile.path];
  } else if (cwd) {
    const abs = join(cwd, prodFile.path);
    if (existsSync(abs)) {
      try {
        fullSource = readFileSync(abs, 'utf8');
      } catch {
        fullSource = null;
      }
    }
  }

  const isPy = /\.py$/i.test(prodFile.path);
  if (fullSource && hunkRanges.length > 0) {
    const extracted = isPy
      ? extractPythonEnclosingFunctions(fullSource, hunkRanges)
      : extractBraceEnclosingFunctions(fullSource, hunkRanges);
    if (extracted.length > 0) return extracted;
  }

  // Patch-only fallback: when a hunk adds a brand-new file (`oldCount === 0`), extract
  // individual functions so function A's depth logic cannot cross-contaminate with an
  // unrelated function B's parameters. For partial hunks of existing files, keep the
  // hunk header + unchanged context + added lines intact (the hunk may stop before `}`).
  const results = [];
  for (const h of hunkRanges) {
    const combined = `${h.header ? `${h.header}\n` : ''}${h.contextAndAdded}`;
    if (h.oldCount === 0) {
      const subRanges = [{ start: 1, end: combined.split(/\r?\n/).length, added: h.added }];
      const extracted = isPy
        ? extractPythonEnclosingFunctions(combined, subRanges)
        : extractBraceEnclosingFunctions(combined, subRanges);
      if (extracted.length > 0) {
        for (const fn of extracted) {
          results.push({
            startLine: h.start + fn.startLine - 1,
            endLine: h.start + fn.endLine - 1,
            body: fn.body,
            addedInRange: fn.body,
          });
        }
        continue;
      }
    }
    results.push({
      startLine: h.start,
      endLine: h.end,
      body: combined,
      addedInRange: h.added,
    });
  }
  return results;
}

// ============================================================================
// Core Structural Signals (Zero Flush / Rollback Rules, Zero Task Hardcoding)
// ============================================================================

// Modified lines introduce deferred scope/depth exit OR enter/exit depth mutation
const DEPTH_DEFERRED_OR_MUTATION_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec|release|unwind|restore)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Route|Frame|Level)?\s*\(|(?:enter|exit|push|pop)_?(?:Subroute|Route_?Scope|Nested_?Route|Scope_?Depth|Middleware_?Depth|Depth|Scope)\s*\(|[A-Za-z0-9_.]*(?:subroute|route|nest|nesting|handler|middleware|scope|error)_?depth\s*(?:\+\+|--|\+=|-=)|(?:st|state|ctx|req|tracker|guard)\.(?:depth|cur_?depth|current_?depth|subroute_?depth|scope_?depth)\s*(?:\+\+|--|\+=|-=)|with\s+[A-Za-z0-9_.]*(?:enter|push|track|scope)[A-Za-z0-9_]*(?:depth|subroute|scope|level)[A-Za-z0-9_]*\s*\()/i;

// JS/TS/Python/Java finally-based depth decrement when paired with depth increment in the same function
const FINALLY_DEPTH_EXIT_RE =
  /\bfinally\b[\s\S]{0,240}\b(?:(?:exit|leave|pop|dec|release|restore)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Level)?\s*\(|[A-Za-z0-9_.]*depth\s*(?:--|-=))/i;

// Enclosing function passes an outer continuation (`next`, `call_next`, `next_handler`, `chain`)
// into a compiled/delegated sub-chain or handler call.
const OUTER_CONTINUATION_HANDOFF_RE =
  /\b(?:Compile\s*\(\s*next\b|compile[A-Za-z0-9_]*\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler)\b|ServeHTTP\s*\([^)]*,\s*next\b|next\.ServeHTTP\s*\(|call_next\s*\(|chain\.doFilter\s*\(|nextHandler\s*\(|next_handler\s*\(|invokeNext\s*\(|dispatch\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler)\b|run[A-Za-z0-9_]*\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler)\b)/;

// Broader check: enclosing function signature accepts an outer middleware continuation param
// AND body forwards that continuation variable into a sub-chain invocation.
const CONTINUATION_PARAM_RE =
  /\((?:[^)]*,)?\s*(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\b/;

const CONTINUATION_FORWARD_RE =
  /\b[A-Za-z0-9_.]+\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\b[^)]*\)/;

// Exclude plain flat hop counters that have NO depth exit/decrement/deferred unwind
const HAS_EXIT_OR_DECREMENT_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec|release|unwind|restore)|(?:exit|leave|pop)_?(?:Subroute|Route_?Scope|Scope_?Depth|Depth|Scope)\s*\(|with\s+[A-Za-z0-9_.]*(?:enter|push|track|scope)[A-Za-z0-9_]*(?:depth|subroute|scope|level)|\bfinally\b[\s\S]{0,200}(?:exit|pop|dec|depth\s*(?:--|-=))|[A-Za-z0-9_.]*depth\s*(?:--|-=\s*1))/i;

// Intra-patch consistency bonus signal: another function/file (dry-run/explain/trace/simulate)
// calls synchronous depth exit (NOT via `defer` around an outer `next` continuation).
const EXPLAIN_OR_DRYRUN_PATH_OR_NAME_RE =
  /(?:explain|tracer|dry[-_]?run|simulate|static[-_]?walk|inspect[-_]?route|trace[-_]?branch|trace[-_]?bundle|trace[-_]?chain|trace\.go|trace\.mjs|trace\.py)/i;

const SYNC_DEPTH_EXIT_CALL_RE =
  /\b(?:exitDepth|exit_depth|exitSubroute|exit_subroute|exitScope|exit_scope|popDepth|pop_depth|popScope|pop_scope|leaveDepth|leave_depth|leaveScope|leave_scope)\s*\(\s*\)/i;

function detectDryRunSyncAsymmetry(prodFiles, liveFlaggedPaths) {
  const syncWalkers = [];
  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added);
    if (!SYNC_DEPTH_EXIT_CALL_RE.test(clean)) continue;
    const isDryRunFile =
      EXPLAIN_OR_DRYRUN_PATH_OR_NAME_RE.test(pf.path) || EXPLAIN_OR_DRYRUN_PATH_OR_NAME_RE.test(clean);
    if (!isDryRunFile) continue;

    // Confirm there is a non-deferred synchronous exit call (not `defer ...exitDepth()`)
    const lines = clean.split(/\r?\n/);
    const hasSyncExit = lines.some(
      (ln) => SYNC_DEPTH_EXIT_CALL_RE.test(ln) && !/\bdefer\b/.test(ln) && !/\bfunc\b|\bdef\b|\bfunction\b/.test(ln),
    );
    if (hasSyncExit && !liveFlaggedPaths.includes(pf.path)) {
      syncWalkers.push(pf.path);
    }
  }
  return syncWalkers;
}

// ============================================================================
// Executable Test Falsification Check (Comments & Strings Stripped)
// ============================================================================

function evaluateSiblingContinuationTests(testFiles) {
  let hasLegalSequentialSibling = false;
  let hasNestedBreach = false;
  let hasUnwind = false;
  let hasParity = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    for (const blk of blocks.length ? blocks : [{ body: tf.added }]) {
      // Quoted test titles and messages are not evidence. Case identifiers can
      // identify the scenario, but only comparisons can establish its outcome.
      const code = stripCommentsAndStrings(blk.body);
      const words = code.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
      const atLimit = /\bmax_?depth\s*[:=]\s*1\b/i.test(code);
      // Go tests fail on a mismatch. Normalize those guards to the
      // equality asserted in the JS and Python workspaces.
      const checks = code.split(/[\n;]/).flatMap((line) => {
        if (/\bif\b/.test(line) && /\bt\.(?:Fatal|Error|Fail)\w*\b/.test(code)) {
          return [line.replace(/!=|==/g, (op) => op === '!=' ? '==' : '!=')];
        }
        return /\b(?:assert\w*|require|expect|self\.assert\w*)\b/.test(line) ? [line] : [];
      }).join('\n');
      const success = /\bstatus(?:_?code)?\s*(?:===?|,)\s*(?:200|(?:http\.)?StatusOK)\b/i.test(checks);
      const peakOne = /\bpeak_?depth\s*(?:===?|,)\s*1\b/i.test(checks);
      const restored = /\b(?:current|cur)_?depth\s*(?:===?|,)\s*0\b/i.test(checks);
      const rejection = /\bstatus(?:_?code)?\s*(?:===?|,)\s*(?:508|(?:http\.)?StatusLoopDetected)\b/i.test(checks)
        || /\b(?:assertRaises|throws|rejects)\s*\(|\berr\s*!=\s*nil\b/.test(checks);

      if (atLimit && /\b(?:siblings?|sequential|consecutive|adjacent)\b/i.test(words) && success && peakOne && restored) {
        hasLegalSequentialSibling = true;
      }
      if (atLimit && /\b(?:nested|grandchild|recursive)\b/i.test(words) && rejection) hasNestedBreach = true;
      if (/\b(?:terminal|early return|error child|child error)\b/i.test(words) && restored) hasUnwind = true;
      if (/\b(?:expl\w*|dry run|trace\w*|parity)\b/i.test(words)
          && /\bpeak_?depth\s*(?:===?|,)\s*(?:\w+\.)+peak_?depth\b/i.test(checks)) hasParity = true;
    }
  }

  const hasUnwindOrParityCheck = hasUnwind && hasParity;
  return {
    hasLegalSequentialSibling,
    hasNestedBreach,
    hasUnwindOrParityCheck,
    satisfied: hasLegalSequentialSibling && hasNestedBreach && hasUnwindOrParityCheck,
  };
}

/**
 * Main standalone $0 detector for Study 20.
 *
 * Accepts:
 *  - `patchText`: unified diff string
 *  - `cwd`: optional repository working directory to read full enclosing functions from disk
 *  - `fileContents`: optional `{ [relPath]: fullSource }` map (for diskless/replay enclosing context)
 *  - `prodFiles` / `testFiles`: optional pre-parsed arrays
 */
export function detectEnclosingSiblingContinuation({
  patchText = '',
  cwd = null,
  fileContents = null,
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatchWithHunks(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  const flaggedFiles = [];
  const matchedDetails = [];

  for (const pf of prod) {
    const contexts = getModifiedFunctionContexts(pf, { cwd, fileContents });
    let fileFlagged = false;
    let unchangedContinuationOnly = false;

    for (const ctx of contexts) {
      const cleanAdded = stripCommentsAndStrings(ctx.addedInRange || '');
      const cleanBody = stripCommentsAndStrings(ctx.body || '');

      const hasDepthStateInAdded =
        (DEPTH_DEFERRED_OR_MUTATION_RE.test(cleanAdded) || FINALLY_DEPTH_EXIT_RE.test(cleanAdded)) &&
        HAS_EXIT_OR_DECREMENT_RE.test(cleanBody);
      if (!hasDepthStateInAdded) continue;

      const hasContinuationInBody =
        OUTER_CONTINUATION_HANDOFF_RE.test(cleanBody) ||
        (CONTINUATION_PARAM_RE.test(cleanBody) && CONTINUATION_FORWARD_RE.test(cleanBody));
      if (!hasContinuationInBody) continue;

      const continuationWasOnlyInUnchangedContext = !OUTER_CONTINUATION_HANDOFF_RE.test(cleanAdded);
      fileFlagged = true;
      if (continuationWasOnlyInUnchangedContext) unchangedContinuationOnly = true;
    }

    if (fileFlagged) {
      flaggedFiles.push(pf.path);
      matchedDetails.push({
        path: pf.path,
        unchangedContinuationOnly,
      });
    }
  }

  if (flaggedFiles.length === 0) {
    return {
      triggered: false,
      triggers: [],
      flaggedFiles: [],
      syncDryRunWalkers: [],
      testCoverage: {
        hasLegalSequentialSibling: false,
        hasNestedBreach: false,
        hasUnwindOrParityCheck: false,
        satisfied: false,
      },
      auditBlock: '',
    };
  }

  const testCoverage = evaluateSiblingContinuationTests(tests);
  if (testCoverage.satisfied) {
    return {
      triggered: false,
      triggers: [],
      flaggedFiles,
      syncDryRunWalkers: [],
      testCoverage,
      auditBlock: '',
    };
  }

  const syncDryRunWalkers = detectDryRunSyncAsymmetry(prod, flaggedFiles);
  const triggers = ['enclosing_sibling_continuation_scope'];
  if (syncDryRunWalkers.length > 0) triggers.push('dry_run_vs_live_depth_asymmetry');

  const missingParts = [];
  if (!testCoverage.hasLegalSequentialSibling) {
    missingParts.push('legal sequential siblings at max_depth=1 returning 200 with peak_depth==1 and current_depth restored before sibling 2 enters');
  }
  if (!testCoverage.hasNestedBreach) {
    missingParts.push('a true nested grandchild breach exceeding max_depth=1');
  }
  if (!testCoverage.hasUnwindOrParityCheck) {
    missingParts.push('terminal/error-returning child unwind (restoring depth exactly once with no double-decrement) and live vs dry-run/explain peak_depth agreement');
  }

  const asymmetryNote =
    syncDryRunWalkers.length > 0
      ? ` Note: ${syncDryRunWalkers.slice(0, 2).join(', ')} exits depth synchronously before advancing to siblings, whereas ${flaggedFiles.slice(0, 2).join(', ')} holds exit until after the outer continuation returns (causing current_depth to climb 0->1->2 across sequential siblings).`
      : '';

  const auditBlock =
    `[sibling-continuation-audit:${triggers.join('+')}] ${flaggedFiles.slice(0, 2).join(', ')} adds depth tracking or deferred scope exit inside an enclosing function that hands off to an outer \`next\` continuation.${asymmetryNote} Executable tests are missing discriminating coverage for: ${missingParts.join('; ')}. Wrap the outer \`next\` continuation with a once-only exit before invoking sibling handlers (while still unwinding exactly once on terminal or error returns), and add a test that fails under deferred-exit stacking and passes after repair.`;

  return {
    triggered: true,
    triggers,
    flaggedFiles,
    matchedDetails,
    syncDryRunWalkers,
    testCoverage,
    auditBlock,
  };
}
