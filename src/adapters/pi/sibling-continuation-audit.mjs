// Language-agnostic $0-LLM Enclosing-Function Sibling Continuation Scope Audit
// (`sibling-continuation-audit`, Study 20 — refines Study 15).
//
// Inspects the FULL enclosing function body (via safe checkout reads or unified-diff hunk
// context + headers) whenever a modified hunk adds deferred scope/depth exit or depth
// increment/decrement state inside a function that hands off an outer continuation (`next`,
// `call_next`, `chain.doFilter`, `Compile(next)`, etc.) — catching sequential-sibling depth
// inflation even when the continuation call sits on an unchanged line and without bundling
// unrelated flush or rollback sub-rules.
//
// Clears only when executable (comment- and string-stripped) test assertions verify:
//   1. Legal sequential siblings at `max_depth = 1` succeeding (`200`, `peak_depth == 1`, `current_depth == 0`),
//   2. A true nested grandchild breach exceeding `max_depth = 1` (`508` / error), and
//   3. Terminal or error-returning child unwind (`current_depth == 0`, no double-decrement).
//
// Operates strictly as a pre-F0 1-bullet first-green advisory (`reviewRound === 0`) and/or
// `$0` isolated-reviewer audit block (`<= 2` deliveries/build, `0` mandatory finish holds).
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:go|py|m?js|cjs|tsx?|java|rs|kt|cs|rb)$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

/**
 * Strip line comments, block comments, and string literals while preserving line numbers,
 * Rust `#[...]` attributes, and Rust lifetime tokens (`'a`, `&'static`, `<'_>`).
 */
export function stripCommentsAndStrings(code, filePath = '') {
  const src = String(code ?? '');
  const isRust = String(filePath).endsWith('.rs');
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
    if (ch === "'") {
      if (isRust) {
        const rustChar = /^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(src.slice(i));
        if (rustChar) {
          i += rustChar[0].length;
          out += ' "" ';
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      const prev = i > 0 ? src[i - 1] : '';
      if ((prev === '&' || prev === '<') && /[A-Za-z_]/.test(next ?? '')) {
        let endIdent = i + 2;
        while (endIdent < n && /[A-Za-z0-9_]/.test(src[endIdent])) endIdent += 1;
        if (src[endIdent] !== "'") {
          out += src.slice(i, endIdent);
          i = endIdent;
          continue;
        }
      }
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (q !== '`' && src[i] === '\n') break;
        if (src[i] === '\\') {
          if (src[i + 1] === '\n') out += '\n';
          i += 2;
        } else {
          if (src[i] === '\n') out += '\n';
          i += 1;
        }
      }
      if (i < n && src[i] === q) i += 1;
      out += ' "" ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function splitRustInlineTestTail(source, filePath = '') {
  const raw = String(source ?? '');
  if (!String(filePath).endsWith('.rs')) return { prodSource: raw, inlineTestSource: '' };
  const m = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/.exec(raw);
  if (!m) return { prodSource: raw, inlineTestSource: '' };
  return {
    prodSource: raw.slice(0, m.index),
    inlineTestSource: raw.slice(m.index),
  };
}

export function parseUnifiedPatchWithHunks(patchText) {
  const files = [];
  const raw = String(patchText ?? '');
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
      },
    ];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = toPosix(header[2]);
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
      isTest: isBaselineTestFilePath(path),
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
    });
  }
  return files;
}

function collectWorkspaceHunkChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], testFiles: [] };
  const prodByPath = new Map();
  const testByPath = new Map();
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw.replace(/^"|"$/g, ''));
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U3', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatchWithHunks(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { ...entry, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { inlineTestSource } = splitRustInlineTestTail(diskText, entry.path);
        prodByPath.set(entry.path, entry);
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, {
            path: entry.path,
            isTest: true,
            added: inlineTestSource,
            hunks: [],
          });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isBaselineTestFilePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text, hunks: [] });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) {
          const lineCount = prodSource.split(/\r?\n/).length;
          prodByPath.set(rel, {
            path: rel,
            isTest: false,
            added: prodSource,
            removed: '',
            hunks: [
              {
                oldStart: 0,
                oldCount: 0,
                newStart: 1,
                newCount: lineCount,
                header: '',
                added: prodSource,
                contextAndAdded: prodSource,
              },
            ],
          });
        }
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource, hunks: [] });
        }
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

const BRACE_FUNC_START_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:public|private|protected|internal|static|final|override|async|pub(?:\([^)]*\))?|\s)*(?:func\s*(?:\([^)]*\)\s*)?[A-Za-z_][A-Za-z0-9_]*|function\s*\*?\s*[A-Za-z_][A-Za-z0-9_]*|fn\s+[A-Za-z_][A-Za-z0-9_]*|(?:async\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{)/;

const PY_FUNC_START_RE = /^(\s*)(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/;

function additionsWithin(ranges, start, end) {
  return ranges
    .flatMap((range) => {
      if (range.start > end || range.end < start) return [];
      if (!range.addedLineNumbers) return [range.added];
      return range.added.split('\n').filter((_, i) => {
        const line = range.addedLineNumbers[i];
        return line >= start && line <= end;
      });
    })
    .join('\n');
}

function extractPythonEnclosingFunctions(source, hunkRanges) {
  const lines = source.split(/\r?\n/);
  const seen = new Set();
  const bodies = [];

  for (const range of hunkRanges) {
    const startIdx = Math.max(0, Math.min(lines.length - 1, range.start - 1));
    const endIdx = Math.max(startIdx, Math.min(lines.length - 1, range.end - 1));

    const candidateDefLines = new Set();
    let probeIndent = Infinity;
    for (let i = startIdx; i <= endIdx; i += 1) {
      if (lines[i].trim()) {
        const ind = lines[i].match(/^(\s*)/)[1].length;
        if (ind < probeIndent) probeIndent = ind;
      }
      if (PY_FUNC_START_RE.test(lines[i])) candidateDefLines.add(i);
    }
    for (let i = startIdx; i >= 0; i -= 1) {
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

function extractBraceEnclosingFunctions(source, filePath, hunkRanges) {
  const lines = source.split(/\r?\n/);
  const funcs = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (!BRACE_FUNC_START_RE.test(ln)) continue;
    if (/^\s*(?:if|else\s+if|for|while|switch|catch|match|loop|synchronized)\b/.test(ln)) continue;
    let braceIdx = i;
    let opened = false;
    let depth = 0;
    for (let j = i; j < lines.length; j += 1) {
      const stripped = stripCommentsAndStrings(lines[j], filePath);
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
  const hunkRanges = (prodFile.hunks ?? []).map((h) => ({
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
  } else if (cwd && resolveInsideCheckout(cwd, prodFile.path).ok) {
    fullSource = readAuditSource(cwd, prodFile.path);
  }
  if (fullSource && prodFile.path.endsWith('.rs')) {
    fullSource = splitRustInlineTestTail(fullSource, prodFile.path).prodSource;
  }

  const isPy = /\.py$/i.test(prodFile.path);
  if (fullSource && hunkRanges.length > 0) {
    const extracted = isPy
      ? extractPythonEnclosingFunctions(fullSource, hunkRanges)
      : extractBraceEnclosingFunctions(fullSource, prodFile.path, hunkRanges);
    if (extracted.length > 0) return extracted;
  }

  const results = [];
  for (const h of hunkRanges) {
    const combined = `${h.header ? `${h.header}\n` : ''}${h.contextAndAdded}`;
    if (h.oldCount === 0) {
      const subRanges = [{ start: 1, end: combined.split(/\r?\n/).length, added: h.added }];
      const extracted = isPy
        ? extractPythonEnclosingFunctions(combined, subRanges)
        : extractBraceEnclosingFunctions(combined, prodFile.path, subRanges);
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

const DEPTH_DEFERRED_OR_MUTATION_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec|release|unwind|restore)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Route|Frame|Level)?\s*\(|(?:enter|exit|push|pop)_?(?:Subroute|Route_?Scope|Nested_?Route|Scope_?Depth|Middleware_?Depth|Depth|Scope)\s*\(|[A-Za-z0-9_.]*(?:subroute|route|nest|nesting|handler|middleware|scope|error)_?depth\s*(?:\+\+|--|\+=|-=)|(?:st|state|ctx|req|tracker|guard)\.(?:depth|cur_?depth|current_?depth|subroute_?depth|scope_?depth)\s*(?:\+\+|--|\+=|-=)|with\s+[A-Za-z0-9_.]*(?:enter|push|track|scope)[A-Za-z0-9_]*(?:depth|subroute|scope|level)[A-Za-z0-9_]*\s*\()/i;

const FINALLY_DEPTH_EXIT_RE =
  /\bfinally\b[\s\S]{0,240}\b(?:(?:exit|leave|pop|dec|release|restore)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Level)?\s*\(|[A-Za-z0-9_.]*depth\s*(?:--|-=))/i;

const OUTER_CONTINUATION_HANDOFF_RE =
  /\b(?:Compile\s*\(\s*next\b|compile[A-Za-z0-9_]*\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler)\b|ServeHTTP\s*\([^)]*,\s*next\b|next\.ServeHTTP\s*\(|call_next\s*\(|chain\.doFilter\s*\(|nextHandler\s*\(|next_handler\s*\(|invokeNext\s*\(|dispatch\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler)\b|run[A-Za-z0-9_]*\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler)\b)/;

const CONTINUATION_PARAM_RE =
  /\((?:[^)]*,)?\s*(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\b/;

const CONTINUATION_FORWARD_RE =
  /\b[A-Za-z0-9_.]+\s*\([^)]*\b(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\b[^)]*\)/;

const HAS_EXIT_OR_DECREMENT_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec|release|unwind|restore)|(?:exit|leave|pop)_?(?:Subroute|Route_?Scope|Scope_?Depth|Depth|Scope)\s*\(|with\s+[A-Za-z0-9_.]*(?:enter|push|track|scope)[A-Za-z0-9_]*(?:depth|subroute|scope|level)|\bfinally\b[\s\S]{0,200}(?:exit|pop|dec|depth\s*(?:--|-=))|[A-Za-z0-9_.]*depth\s*(?:--|-=\s*1))/i;

function evaluateSiblingContinuationTests(testFiles) {
  let hasLegalSequentialSibling = false;
  let hasNestedBreach = false;
  let hasUnwind = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    for (const blk of blocks.length ? blocks : [{ name: '', body: tf.added }]) {
      const code = stripCommentsAndStrings(blk.body, tf.path);
      const identName = /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(blk.name ?? '')) ? blk.name : '';
      const words = `${identName}\n${code}`.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
      const atLimit = /\bmax_?depth\s*(?::=|=|:)\s*1\b/i.test(code);
      const checks = code
        .split(/[\n;]/)
        .flatMap((line) => {
          if (/\bif\b/.test(line) && /\bt\.(?:Fatal|Error|Fail)\w*\b/.test(code)) {
            return [line.replace(/!=|==/g, (op) => (op === '!=' ? '==' : '!='))];
          }
          return /\b(?:assert\w*|require|expect|self\.assert\w*)\b/.test(line) ? [line] : [];
        })
        .join('\n');
      const success = /\bstatus(?:_?code)?\s*(?:===?|,)\s*(?:200|(?:http\.)?StatusOK)\b/i.test(checks);
      const peakOne = /\bpeak_?depth\s*(?:===?|,)\s*1\b/i.test(checks);
      const restored = /\b(?:current|cur)_?depth\s*(?:===?|,)\s*0\b/i.test(checks);
      const rejection =
        /\bstatus(?:_?code)?\s*(?:===?|,)\s*(?:508|(?:http\.)?StatusLoopDetected)\b/i.test(checks) ||
        /\b(?:assertRaises|throws|rejects)\s*\(|\berr\s*!=\s*nil\b/.test(checks);

      if (atLimit && /\b(?:siblings?|sequential|consecutive|adjacent)\b/i.test(words) && success && peakOne && restored) {
        hasLegalSequentialSibling = true;
      }
      if (atLimit && /\b(?:nested|grandchild|recursive)\b/i.test(words) && rejection) {
        hasNestedBreach = true;
      }
      if (/\b(?:terminal|early return|error child|child error)\b/i.test(words) && restored) {
        hasUnwind = true;
      }
    }
  }

  return {
    hasLegalSequentialSibling,
    hasNestedBreach,
    hasUnwind,
    satisfied: hasLegalSequentialSibling && hasNestedBreach && hasUnwind,
  };
}

/**
 * Analyze workspace or explicit patch diff for enclosing-function sibling continuation
 * scope hazards (`enclosing_sibling_continuation_scope`).
 */
export function analyzeSiblingContinuationScope({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  fileContents = null,
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = parseUnifiedPatchWithHunks(patchText);
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceHunkChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const flaggedFiles = [];
  const matchedDetails = [];

  for (const pf of prod) {
    const contexts = getModifiedFunctionContexts(pf, { cwd, fileContents });
    let fileFlagged = false;
    let unchangedContinuationOnly = false;

    for (const ctx of contexts) {
      const cleanAdded = stripCommentsAndStrings(ctx.addedInRange || '', pf.path);
      const cleanBody = stripCommentsAndStrings(ctx.body || '', pf.path);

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
      matchedDetails: [],
      testCoverage: {
        hasLegalSequentialSibling: false,
        hasNestedBreach: false,
        hasUnwind: false,
        satisfied: false,
      },
      bullets: [],
      auditBlock: '',
    };
  }

  const testCoverage = evaluateSiblingContinuationTests(tests);
  if (testCoverage.satisfied) {
    return {
      triggered: false,
      triggers: [],
      flaggedFiles,
      matchedDetails,
      testCoverage,
      bullets: [],
      auditBlock: '',
    };
  }

  const missingParts = [];
  if (!testCoverage.hasLegalSequentialSibling) {
    missingParts.push(
      'legal sequential siblings at max_depth=1 returning 200 with peak_depth==1 and current_depth restored before sibling 2 enters',
    );
  }
  if (!testCoverage.hasNestedBreach) {
    missingParts.push('a true nested grandchild breach exceeding max_depth=1');
  }
  if (!testCoverage.hasUnwind) {
    missingParts.push('terminal/error-returning child unwind restoring depth once with no double-decrement');
  }

  const bullet =
    `- [sibling-continuation-audit:enclosing_sibling_continuation_scope] ${flaggedFiles.slice(0, 2).join(', ')} adds depth tracking or deferred scope exit inside an enclosing function that hands off to an outer \`next\` continuation. Executable tests are missing discriminating coverage for: ${missingParts.join('; ')}. Wrap the outer \`next\` continuation with a once-only exit before invoking sibling handlers (while still unwinding exactly once on terminal or error returns), and verify sequential siblings at max_depth=1 pass before a nested grandchild fails.`;

  const auditBlock = [
    '[sibling-continuation-audit] Unverified enclosing-function sibling continuation scope hazard:',
    bullet,
    'Verify sequential siblings do not stack depth across an outer continuation handoff before approving.',
  ].join('\n');

  return {
    triggered: true,
    triggers: ['enclosing_sibling_continuation_scope'],
    flaggedFiles,
    matchedDetails,
    testCoverage,
    bullets: [bullet],
    auditBlock,
  };
}

export function formatSiblingContinuationAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createSiblingContinuationTracker() {
  let firstGreenNoteDelivered = false;

  return {
    reset() {
      firstGreenNoteDelivered = false;
    },
    peekFirstGreenBullets(snapshot) {
      if (firstGreenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      firstGreenNoteDelivered = true;
    },
    getState() {
      return { firstGreenNoteDelivered };
    },
  };
}
