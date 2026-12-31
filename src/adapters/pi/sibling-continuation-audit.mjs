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

const DEPTH_HELPER_OR_LEGACY_MUTATION_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec|release|unwind|restore)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Route|Frame|Level|Container)?\s*\(|(?:enter|exit|push|pop)_?(?:Subroute|Container|Route_?Scope|Nested_?Route|Scope_?Depth|Middleware_?Depth|Depth|Scope)\s*\(|[A-Za-z0-9_.]*(?:subroute|route|nest|nesting|handler|middleware|scope|error)_?depth\s*(?:\+\+|--|\+=|-=)|(?:st|state|ctx|req|tracker|guard)\.(?:depth|cur_?depth|current_?depth|subroute_?depth|scope_?depth)\s*(?:\+\+|--|\+=|-=)|with\s+[A-Za-z0-9_.]*(?:enter|push|track|scope)[A-Za-z0-9_]*(?:depth|subroute|scope|level|container)[A-Za-z0-9_]*\s*\()/i;

const FINALLY_DEPTH_EXIT_RE =
  /\bfinally\b[\s\S]{0,240}\b(?:(?:exit|leave|pop|dec|release|restore)[A-Za-z0-9_]*(?:Depth|Subroute|Scope|Level|Container)?\s*\(|[A-Za-z0-9_.]*depth[A-Za-z0-9_]*\s*(?:--|-=))/i;

const CALL_ARG_SPAN_SRC = '(?:[^()\\n]|\\([^()\\n]*\\))*';

const OUTER_CONTINUATION_HANDOFF_RE = new RegExp(
  `(?:\\bCompile\\s*\\(\\s*(?:\\(\\s*)*next\\b|\\bcompile[A-Za-z0-9_]*\\s*\\(${CALL_ARG_SPAN_SRC}\\b(?:next|call_next|next_handler|nextHandler)\\b|\\bServeHTTP\\s*\\(${CALL_ARG_SPAN_SRC},\\s*(?:\\(\\s*)*next\\b|(?:\\(\\s*)*\\bnext\\b(?:\\s*\\))*\\s*\\.\\s*ServeHTTP\\s*\\(|(?:\\(\\s*)*\\b(?:call_next|nextHandler|next_handler|invokeNext)\\b(?:\\s*\\))*\\s*\\(|(?:\\(\\s*)*\\b(?:chain|filterChain)\\b(?:\\s*\\))*\\s*\\.\\s*doFilter\\s*\\(|\\b(?:dispatch|run[A-Za-z0-9_]*)\\s*\\(${CALL_ARG_SPAN_SRC}\\b(?:next|call_next|next_handler|nextHandler)\\b)`,
);

const CONTINUATION_PARAM_RE =
  /\((?:[^()\n]*,)?\s*(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\b/;

const CONTINUATION_FORWARD_RE = new RegExp(
  `\\b(?!if\\b|for\\b|while\\b|switch\\b|catch\\b|return\\b|func\\b|function\\b|def\\b|fn\\b)[A-Za-z0-9_.]+\\s*\\(${CALL_ARG_SPAN_SRC}\\b(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\\b${CALL_ARG_SPAN_SRC}\\)`,
);

const HAS_EXIT_OR_DECREMENT_RE =
  /\b(?:defer\s+[A-Za-z0-9_.]*(?:exit|leave|pop|dec|release|unwind|restore)|(?:exit|leave|pop)_?(?:Subroute|Container|Route_?Scope|Scope_?Depth|Depth|Scope)\s*\(|with\s+[A-Za-z0-9_.]*(?:enter|push|track|scope)[A-Za-z0-9_]*(?:depth|subroute|scope|level|container)|\bfinally\b[\s\S]{0,200}(?:exit|pop|dec|[A-Za-z0-9_.]*depth[A-Za-z0-9_]*\s*(?:--|-=))|[A-Za-z0-9_.]*depth[A-Za-z0-9_]*\s*(?:--|-=\s*1))/i;

const DEPTH_WORD_BOUNDARY_RE = /(?:^|_|[a-z0-9])depth(?:$|_|[A-Z0-9])/i;
const DEPTH_STATIC_NON_COUNTER_RE =
  /(?:^|_)(?:max|min|limit|cap|peak|budget|threshold|want|expected)(?:$|_|[A-Z0-9])|[a-z0-9](?:Max|Min|Limit|Cap|Peak|Budget|Threshold|Want|Expected)(?:$|_|[A-Z0-9])/;

function isDepthCounterIdentifier(ident) {
  const clean = String(ident ?? '').trim();
  if (!clean || !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(clean)) return false;
  const leaf = clean.split('.').at(-1).replace(/^_+/, '');
  if (!leaf || !DEPTH_WORD_BOUNDARY_RE.test(leaf)) return false;
  if (DEPTH_STATIC_NON_COUNTER_RE.test(leaf)) return false;
  return true;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractBalancedBraceSlice(code, openBraceIdx) {
  let depth = 0;
  for (let i = openBraceIdx; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) return { end: i + 1, text: code.slice(openBraceIdx, i + 1) };
    }
  }
  return { end: code.length, text: code.slice(openBraceIdx) };
}

function extractDeferAndFinallyRegions(code) {
  const regions = [];
  const deferRe = /\b(?:defer|finally)\b/g;
  let m;
  while ((m = deferRe.exec(code)) !== null) {
    const kw = m[0];
    const start = m.index;
    const rest = code.slice(start + kw.length);
    const headerMatch = /^\s*(?:func\s*\([^)]*\)\s*)?\{/.exec(rest);
    if (headerMatch) {
      const braceIdx = start + kw.length + headerMatch[0].length - 1;
      const blk = extractBalancedBraceSlice(code, braceIdx);
      let end = blk.end;
      const callTail = /^\s*\([^)\n]*\)/.exec(code.slice(end));
      if (callTail) end += callTail[0].length;
      regions.push({ start, end, text: code.slice(start, end) });
      deferRe.lastIndex = end;
      continue;
    }
    if (kw === 'finally' && /^\s*:/.test(rest)) {
      const end = Math.min(code.length, start + 280);
      regions.push({ start, end, text: code.slice(start, end) });
      continue;
    }
    const lineEnd = code.indexOf('\n', start);
    const end = lineEnd === -1 ? code.length : lineEnd;
    regions.push({ start, end, text: code.slice(start, end) });
  }
  return regions;
}

function extractUnwoundDepthCounters(unwindText) {
  const counters = new Set();
  for (const m of unwindText.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*(?:--|-=\s*[^;\n)}]+)/g)) {
    if (isDepthCounterIdentifier(m[1])) counters.add(m[1]);
  }
  for (const m of unwindText.matchAll(/--\s*([A-Za-z_][A-Za-z0-9_.]*)/g)) {
    if (isDepthCounterIdentifier(m[1])) counters.add(m[1]);
  }
  for (const m of unwindText.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(?!=)([^;\n)}]+)/g)) {
    if (!isDepthCounterIdentifier(m[1])) continue;
    const rhs = m[2].trim();
    if (/-\s*1\b/.test(rhs) || (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(rhs) && rhs !== m[1])) {
      counters.add(m[1]);
    }
  }
  return [...counters];
}

function hasSameCounterEntryAndDeferredExit(cleanAdded, cleanBody) {
  const regions = extractDeferAndFinallyRegions(cleanBody);
  if (regions.length === 0) return false;
  const unwindText = regions.map((r) => r.text).join('\n');
  const counters = extractUnwoundDepthCounters(unwindText);
  if (counters.length === 0) return false;

  let nonUnwindBody = '';
  let cursor = 0;
  for (const r of regions) {
    if (r.start > cursor) nonUnwindBody += cleanBody.slice(cursor, r.start);
    nonUnwindBody += '\n';
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < cleanBody.length) nonUnwindBody += cleanBody.slice(cursor);

  for (const counter of counters) {
    const esc = escapeRegExp(counter);
    const entryMutationRe = new RegExp(
      `(?:^|[^A-Za-z0-9_.])(?:${esc}\\s*(?:\\+\\+|\\+=\\s*[^;\\n]+|(?::=|=)(?!=)\\s*(?!0\\b)[^;\\n]+)|\\+\\+\\s*${esc})`,
    );
    const touchedInAddedRe = new RegExp(`(?:^|[^A-Za-z0-9_.])${esc}(?![A-Za-z0-9_])`);
    if (
      entryMutationRe.test(nonUnwindBody) &&
      (touchedInAddedRe.test(cleanAdded) || /\b(?:defer|finally)\b/.test(cleanAdded))
    ) {
      return true;
    }
  }
  return false;
}

function hasDepthStateWithDeferredExit(cleanAdded, cleanBody) {
  const legacyMatch =
    (DEPTH_HELPER_OR_LEGACY_MUTATION_RE.test(cleanAdded) || FINALLY_DEPTH_EXIT_RE.test(cleanAdded)) &&
    HAS_EXIT_OR_DECREMENT_RE.test(cleanBody);
  if (legacyMatch) {
    // Guard against unrelated `defer exit()` when no depth/subroute/container/scope identifier appears anywhere.
    if (/(?:depth|subroute|container|route_?scope|nested_?route|scope_?depth|middleware_?depth)/i.test(cleanBody)) {
      return true;
    }
  }
  return hasSameCounterEntryAndDeferredExit(cleanAdded, cleanBody);
}

function stripFunctionDeclarations(code) {
  return code
    .replace(/\bfunc\b\s*(?:\([^)]*\)\s*)?[A-Za-z_]?[A-Za-z0-9_]*\s*\([^)]*\)/g, 'func __DECL__()')
    .replace(/\bfunction\s*\*?\s*[A-Za-z_]?[A-Za-z0-9_]*\s*\([^)]*\)/g, 'function __DECL__()')
    .replace(/\bdef\s+[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)/g, 'def __DECL__()')
    .replace(/\bfn\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*<[^>]*>)?\s*\([^)]*\)/g, 'fn __DECL__()')
    .replace(
      /^\s*(?:(?:public|private|protected|internal|static|final|override|async|virtual)\s+)+[A-Za-z0-9_<>,[\]?.]+\s+[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)/gm,
      'void __DECL__()',
    );
}

function collectExitCallbackIdents(cleanBody) {
  const idents = new Set();
  for (const m of cleanBody.matchAll(
    /\b([A-Za-z_][A-Za-z0-9_]*)\s*(?:,\s*[A-Za-z_][A-Za-z0-9_]*)?\s*(?::=|=)\s*[A-Za-z0-9_.]*(?:enter|push|acquire|begin)[A-Za-z0-9_]*(?:Depth|Subroute|Container|Scope|Route|Frame|Level)\s*\(/gi,
  )) {
    idents.add(m[1]);
  }
  for (const m of cleanBody.matchAll(/\bdefer\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*\)/g)) {
    idents.add(m[1]);
  }
  return idents;
}

function hasUnwindStatement(snippet, exitIdents) {
  if (!snippet || !snippet.trim()) return false;
  if (extractUnwoundDepthCounters(snippet).length > 0) return true;
  if (/\b(?:exit|leave|unwind|restore|release|pop|dec)[A-Za-z0-9_]*\s*\(/.test(snippet)) return true;
  return [...exitIdents].some((id) => new RegExp(`\\b${escapeRegExp(id)}\\s*\\(`).test(snippet));
}

/**
 * Extract only the fallthrough code before `contInvokeIdx` inside a single closure body:
 * - Drops any nested `{ ... }` block that contains an early exit (`return`, `panic`, `throw`,
 *   `continue`, `break`) so an error-only branch such as `if breach { rt.exitDepth(); return err }`
 *   never masquerades as an unwind covering a fallthrough continuation call.
 * - Keeps top-level statements (`braceDepth === 0`) and fallthrough guard blocks (`if !unwound { unwound = true; exitDepth() }`).
 */
function extractFallthroughBeforeInvoke(ownBeforeInvoke) {
  let out = '';
  let i = 0;
  while (i < ownBeforeInvoke.length) {
    if (ownBeforeInvoke[i] === '{') {
      const blk = extractBalancedBraceSlice(ownBeforeInvoke, i);
      const inner = blk.text.slice(1, -1);
      if (!/\b(?:return|panic|throw|continue|break)\b/.test(inner)) {
        out += `\n${inner}\n`;
      }
      i = blk.end;
      continue;
    }
    out += ownBeforeInvoke[i];
    i += 1;
  }
  return out.replace(/\bdefer\b[^\n;]*/g, '');
}

const CLOSURE_HEADER_RE =
  /(?:\bfunc\s*\([^)]*\)(?:\s*[A-Za-z0-9_*[\].,\s()]+)?|\bfunction\s*\([^)]*\)(?:\s*:\s*[^{]+)?|\([^)]*\)(?:\s*:\s*[^=]+)?\s*=>|\b[A-Za-z_][A-Za-z0-9_]*\s*=>)\s*\{/g;

const DIRECT_CONT_INVOKE_RE =
  /(?:\(\s*)*\b(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain|chain)\b(?:\s*\))*\s*(?:\.\s*(?:ServeHTTP|doFilter)\s*\(|\s*\()/g;

function blankNestedClosureBodies(innerCode) {
  const spans = [];
  let m;
  CLOSURE_HEADER_RE.lastIndex = 0;
  while ((m = CLOSURE_HEADER_RE.exec(innerCode)) !== null) {
    const braceIdx = m.index + m[0].length - 1;
    const blk = extractBalancedBraceSlice(innerCode, braceIdx);
    spans.push({ start: m.index, end: blk.end });
    CLOSURE_HEADER_RE.lastIndex = blk.end;
  }
  if (spans.length === 0) return innerCode;
  let res = innerCode;
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const s = spans[i];
    res = `${res.slice(0, s.start)} __NESTED_CLOSURE__ ${res.slice(s.end)}`;
  }
  return res;
}

function closureHasOwnDeferredDepthExit(ownCode, exitIdents) {
  for (const region of extractDeferAndFinallyRegions(ownCode)) {
    if (hasUnwindStatement(region.text, exitIdents)) return true;
  }
  return false;
}

function maskWrappedContinuations(rawBody, fullCleanBody) {
  const exitIdents = collectExitCallbackIdents(fullCleanBody);
  const contNameRe = /\b(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain)\b/;
  const exitArgRe = /\b(?:exit|leave|unwind|restore|release|pop|dec)[A-Za-z0-9_]*\b/i;

  // 1. Collect all non-defer closures (including nested closures) and evaluate them bottom-up
  // (descending `braceIdx` visits every inner closure before any enclosing outer closure) BEFORE
  // stripping `func(...)` headers so Go return types (`func(w, r) error { ... }`) stay intact.
  let masked = rawBody;
  const candidates = [];
  let cm;
  CLOSURE_HEADER_RE.lastIndex = 0;
  while ((cm = CLOSURE_HEADER_RE.exec(masked)) !== null) {
    const start = cm.index;
    const prefix = masked.slice(Math.max(0, start - 16), start);
    if (/\bdefer\s*$/.test(prefix)) continue;
    const header = cm[0];
    const paramList = /\([^)]*\)/.exec(header)?.[0] ?? header;
    // If the closure declares its own `next` parameter, it is an outer middleware factory, not a wrapper around an existing `next`.
    if (contNameRe.test(paramList)) continue;
    const braceIdx = start + header.length - 1;
    candidates.push({ start, braceIdx });
  }

  candidates.sort((a, b) => b.braceIdx - a.braceIdx);

  for (const cand of candidates) {
    if (masked[cand.braceIdx] !== '{') continue;
    const blk = extractBalancedBraceSlice(masked, cand.braceIdx);
    const inner = blk.text.slice(1, -1);

    // Inspect only statements at THIS closure's own scope (excluding nested callback bodies).
    const ownCode = blankNestedClosureBodies(inner);

    // An enclosing handler closure that installs its own `defer <exitDepth>()` is managing scope,
    // not acting as a pre-unwound continuation wrapper.
    if (closureHasOwnDeferredDepthExit(ownCode, exitIdents)) continue;

    const invokes = [...ownCode.matchAll(DIRECT_CONT_INVOKE_RE)];
    if (invokes.length === 0) continue;

    // Every direct continuation invocation in this closure must have a fallthrough unwind before it.
    const allInvokesUnwound = invokes.every((inv) => {
      const fallthroughPrefix = extractFallthroughBeforeInvoke(ownCode.slice(0, inv.index));
      return hasUnwindStatement(fallthroughPrefix, exitIdents);
    });
    if (!allInvokesUnwound) continue;

    // Ensure no OTHER branch in this closure forwards raw `next` (e.g. `mh.ServeHTTP(w, r, next)`).
    const withoutDirectInvokes = ownCode.replace(
      /(?:\(\s*)*\b(?:next|call_next|next_handler|nextHandler|nextFunc|filterChain|chain)\b(?:\s*\))*\s*(?:\.\s*(?:ServeHTTP|doFilter)\s*\(|\s*\()/g,
      '__DIRECT_INVOKE__(',
    );
    if (
      OUTER_CONTINUATION_HANDOFF_RE.test(withoutDirectInvokes) ||
      CONTINUATION_FORWARD_RE.test(withoutDirectInvokes)
    ) {
      continue;
    }

    masked = `${masked.slice(0, cand.braceIdx)}{ __WRAPPED_CONT__(); }${masked.slice(blk.end)}`;
  }

  // 2. Strip function declarations so a method's own `(..., next Handler)` signature never looks like a call.
  masked = stripFunctionDeclarations(masked);

  // 3. Mask explicit wrapper calls such as `policyWrapContainerNext(next, exit)` or `wrapNext(next, unwind)`.
  masked = masked.replace(
    /\b([A-Za-z_][A-Za-z0-9_.]*)\s*\(([^()\n]*)\)/g,
    (full, callee, argsText) => {
      if (!contNameRe.test(argsText)) return full;
      const leafCallee = callee.split('.').at(-1);
      if (/wrap/i.test(leafCallee)) return '__WRAPPED_CONT__()';
      const parts = argsText.split(',').map((p) => p.trim()).filter(Boolean);
      if (
        parts.length >= 2 &&
        parts.some((p) => !contNameRe.test(p) && (exitArgRe.test(p) || exitIdents.has(p)))
      ) {
        return '__WRAPPED_CONT__()';
      }
      return full;
    },
  );

  return masked;
}

function findInnermostEnclosingBraceBlock(code, pos) {
  const stack = [];
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === '{') {
      stack.push(i);
    } else if (code[i] === '}') {
      const openIdx = stack.pop();
      if (openIdx !== undefined && openIdx < pos && pos < i) {
        return { openIdx, closeIdx: i + 1, isOutermost: stack.length === 0 };
      }
    }
  }
  return null;
}

function findPrecedingTryBlock(code, finallyPos) {
  const before = code.slice(0, finallyPos).trimEnd();
  if (!before.endsWith('}')) return null;
  const closeBrace = code.lastIndexOf('}', finallyPos);
  if (closeBrace < 0) return null;
  let depth = 0;
  for (let i = closeBrace; i >= 0; i -= 1) {
    if (code[i] === '}') depth += 1;
    else if (code[i] === '{') {
      depth -= 1;
      if (depth === 0) {
        const prefix = code.slice(Math.max(0, i - 24), i);
        if (/\btry\s*$/.test(prefix)) {
          return code.slice(i, closeBrace + 1);
        }
        return null;
      }
    }
  }
  return null;
}

function blockEndsWithTerminalExit(blockBody) {
  const trimmed = blockBody.trim();
  if (!trimmed) return false;
  // Strip outer `{` ... `}` if present
  const inner = trimmed.startsWith('{') && trimmed.endsWith('}') ? trimmed.slice(1, -1).trim() : trimmed;
  if (!inner) return false;
  // Check the final top-level statement in `inner` (blanking nested `{ ... }` blocks)
  let topLevel = '';
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === '{') {
      const sub = extractBalancedBraceSlice(inner, i);
      topLevel += ' { } ';
      i = sub.end;
    } else {
      topLevel += inner[i];
      i += 1;
    }
  }
  const stmts = topLevel
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (stmts.length === 0) return false;
  return /^(?:return|panic|throw)\b/.test(stmts.at(-1));
}

/**
 * Determine the active code slice(s) where a `defer` or `finally` depth exit is live:
 * - For `try { ... } finally { exitDepth() }`, only calls inside the `try { ... }` block execute
 *   while depth is still active before `finally` runs.
 * - For `defer exitDepth()`, calls strictly BEFORE the `defer` (unless inside the same block after
 *   depth entry) or AFTER an enclosing `if (...) { ... defer exitDepth(); return ... }` block that
 *   unconditionally returns on every path cannot execute under that `defer`.
 * - Falls back to the full function body when `with enter_depth():` or non-defer/finally scope
 *   helpers are used.
 */
function extractActiveDeferredScopeSlices(cleanBody) {
  const exitIdents = collectExitCallbackIdents(cleanBody);
  const regions = extractDeferAndFinallyRegions(cleanBody).filter((r) =>
    hasUnwindStatement(r.text, exitIdents),
  );
  if (regions.length === 0) return [cleanBody];

  const slices = [];
  for (const r of regions) {
    if (/^\s*finally\b/.test(r.text)) {
      const trySlice = findPrecedingTryBlock(cleanBody, r.start);
      slices.push(trySlice ?? cleanBody.slice(0, r.start));
      continue;
    }
    const blk = findInnermostEnclosingBraceBlock(cleanBody, r.start);
    // A callback constructed between depth entry and defer can be handed
    // to middleware after the defer. Include it, but exclude earlier branches.
    const blockStart = blk ? blk.openIdx + 1 : 0;
    const before = cleanBody.slice(blockStart, r.start);
    const entry = /\b(?:enter|push|acquire|begin)\w*(?:Depth|Subroute|Container|Scope|Level)\s*\(|\b\w*depth\w*\s*(?:\+\+|\+=|=(?!=))/i.exec(before);
    const start = entry ? blockStart + entry.index : r.start;
    if (blk && !blk.isOutermost) {
      const blkText = cleanBody.slice(blk.openIdx, blk.closeIdx);
      if (blockEndsWithTerminalExit(blkText)) {
        // `defer` is registered inside a conditional block that unconditionally returns at the end
        // of that block, so sibling branches after `blk.closeIdx` never registered this `defer`.
        slices.push(cleanBody.slice(start, blk.closeIdx));
        continue;
      }
    }
    slices.push(cleanBody.slice(start));
  }
  return slices.length > 0 ? slices : [cleanBody];
}

function inspectUnwrappedContinuation(cleanBody, cleanAdded) {
  const activeSlices = extractActiveDeferredScopeSlices(cleanBody);
  const hasParam = CONTINUATION_PARAM_RE.test(cleanBody);

  let anyActiveHandoff = false;
  for (const slice of activeSlices) {
    const maskedSlice = maskWrappedContinuations(slice, cleanBody);
    const hasDirectHandoff = OUTER_CONTINUATION_HANDOFF_RE.test(maskedSlice);
    const hasForwardedParam = hasParam && CONTINUATION_FORWARD_RE.test(maskedSlice);
    if (hasDirectHandoff || hasForwardedParam) {
      anyActiveHandoff = true;
      break;
    }
  }
  if (!anyActiveHandoff) {
    return { hasUnwrappedContinuation: false, continuationWasOnlyInUnchangedContext: false };
  }
  const addedWithoutDecls = maskWrappedContinuations(cleanAdded, cleanBody);
  const inAdded =
    OUTER_CONTINUATION_HANDOFF_RE.test(addedWithoutDecls) ||
    (hasParam && CONTINUATION_FORWARD_RE.test(addedWithoutDecls));
  return {
    hasUnwrappedContinuation: true,
    continuationWasOnlyInUnchangedContext: !inAdded,
  };
}

function hasRestoredZeroDepthCheck(checks) {
  for (const m of checks.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*(?:===?|,)\s*0\b/g)) {
    if (isDepthCounterIdentifier(m[1])) return true;
  }
  return false;
}

export function evaluateSiblingContinuationTests(testFiles) {
  let hasSiblingPassAndPeak = false;
  let hasLegalSequentialSibling = false;
  let hasNestedBreach = false;
  let hasUnwind = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    for (const blk of blocks.length ? blocks : [{ name: '', body: tf.added }]) {
      const code = stripCommentsAndStrings(blk.body, tf.path);
      const identName = /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(blk.name ?? '')) ? blk.name : '';
      const words = `${identName}\n${code}`.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
      const atLimit = /\bmax[A-Za-z0-9_]*depth\s*(?::=|=|:)\s*1\b/i.test(code);
      const checks = code
        .split(/[\n;]/)
        .flatMap((line) => {
          if (/\bif\b/.test(line) && /\bt\.(?:Fatal|Error|Fail)\w*\b/.test(code)) {
            return [line.replace(/!=|==/g, (op) => (op === '!=' ? '==' : '!='))];
          }
          return /\b(?:assert\w*|require|expect|self\.assert\w*)\b/.test(line) ? [line] : [];
        })
        .join('\n');
      const success =
        /(?:\bstatus(?:_?code)?|\b[A-Za-z_][A-Za-z0-9_]*\.(?:Code|StatusCode|status_code|status)|\bcode)\s*(?:===?|,)\s*(?:200|(?:http\.)?StatusOK)\b/i.test(
          checks,
        );
      const peakOne =
        /(?:\bpeak[A-Za-z0-9_]*depth|\bdepth[A-Za-z0-9_]*peak|\b(?:[A-Za-z_][A-Za-z0-9_]*\.)*(?:report|policy_?report|stats|metrics|summary|plan)(?:\.[A-Za-z_][A-Za-z0-9_]*)*\.[A-Za-z0-9_]*depth[A-Za-z0-9_]*)\s*(?:===?|,)\s*1\b/i.test(
          checks,
        );
      const restored = hasRestoredZeroDepthCheck(checks);
      const rejection =
        /(?:\bstatus(?:_?code)?|\b[A-Za-z_][A-Za-z0-9_]*\.(?:Code|StatusCode|ErrorStatusCode|status_code|status)|\bcode)\s*(?:===?|,)\s*(?:508|(?:http\.)?StatusLoopDetected)\b/i.test(
          checks,
        ) || /\b(?:assertRaises|throws|rejects)\s*\(|\berr\s*!=\s*nil\b/.test(checks);

      if (atLimit && /\b(?:siblings?|sequential|consecutive|adjacent)\b/i.test(words) && success && peakOne) {
        hasSiblingPassAndPeak = true;
        if (restored) {
          hasLegalSequentialSibling = true;
        }
      }
      if (atLimit && /\b(?:nested|grandchild|recursive)\b/i.test(words) && rejection) {
        hasNestedBreach = true;
      }
      if (/\b(?:terminal|early return|error child|child error|unwind)\b/i.test(words) && restored) {
        hasUnwind = true;
      }
    }
  }

  return {
    hasSiblingPassAndPeak,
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

      if (!hasDepthStateWithDeferredExit(cleanAdded, cleanBody)) continue;

      const cont = inspectUnwrappedContinuation(cleanBody, cleanAdded);
      if (!cont.hasUnwrappedContinuation) continue;

      fileFlagged = true;
      if (cont.continuationWasOnlyInUnchangedContext) unchangedContinuationOnly = true;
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
        hasSiblingPassAndPeak: false,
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
      testCoverage.hasSiblingPassAndPeak
        ? 'post-request current_depth==0 restoration on sequential siblings at max_depth=1'
        : 'legal sequential siblings at max_depth=1 returning 200 with peak_depth==1 and current_depth restored before sibling 2 enters',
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
