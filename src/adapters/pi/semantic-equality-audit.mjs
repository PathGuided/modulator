// Deterministic $0-LLM audit for raw ==/!= comparisons on method-return values
// inside production files that use semantic equality (.Equals/.RawEquals/.Equal/.equals).
// Language-agnostic across Go, Java, Kotlin, C#, TypeScript/JS, Python, and Rust.

const SOURCE_EXT_RE = /\.(?:go|java|kt|kts|cs|ts|tsx|js|jsx|mjs|cjs|py|rs)$/i;
const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|specs?|fixtures|testdata)(?:\/|$)|(?:_test\.[^/]+|\.(?:test|spec)\.[^/]+|test_[^/]+\.py)$/i;

const SEMANTIC_EQ_METHOD_RE = /\.(?:Equals|RawEquals|Equal|DeepEqual|equals)\s*\(/;

// Match `expr.Method() == expr2.Method()` or `expr.Method() != expr2.Method()` (not === / !==).
const METHOD_CALL_RAW_EQ_RE =
  /(?<![!=<>])([A-Za-z_][\w.]*\.[A-Za-z_]\w*\s*\([^()]{0,40}\))\s*([!=]=)(?!=)\s*([A-Za-z_][\w.]*\.[A-Za-z_]\w*\s*\([^()]{0,40}\))/g;

// Method names whose return types are almost always primitive scalars (strings, ints, bools, enums/kinds, Class<?> singletons).
const PRIMITIVE_METHOD_RE =
  /\.(?:len|cap|count|size|length|string|error|name|id|kind|code|status|index|offset|line|col|column|port|host|path|hash|ordinal|int|int32|int64|uint|uint64|float|float64|bool|byte|rune|char|charAt|codePointAt|toString|getName|getId|getCode|getStatus|getIndex|getLine|getClass|handledType|getRawClass|hashCode|is[A-Z]\w*|has[A-Z]\w*|can[A-Z]\w*|should[A-Z]\w*)\s*\(/i;

function isCommentOnlyLine(line) {
  const t = String(line ?? '').trim();
  return !t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('#');
}

function isProductionSourcePath(filePath) {
  const norm = String(filePath ?? '').trim().replaceAll('\\', '/');
  return Boolean(norm) && SOURCE_EXT_RE.test(norm) && !TEST_PATH_RE.test(norm);
}

/**
 * Scan newly written/edited production lines within `fileContent` for raw `==`/`!=`
 * comparisons between non-primitive method return values when the file uses semantic equality.
 */
export function findSemanticEqualityCandidatesInText({ filePath, addedText, fullFileText = '' }) {
  if (!isProductionSourcePath(filePath)) return [];
  const contextText = `${fullFileText}\n${addedText}`;
  if (!SEMANTIC_EQ_METHOD_RE.test(contextText)) return [];

  const fullLines = typeof fullFileText === 'string' && fullFileText ? fullFileText.split(/\r?\n/) : [];
  const hits = [];
  const seen = new Set();

  for (const rawLine of String(addedText ?? '').split(/\r?\n/)) {
    if (isCommentOnlyLine(rawLine)) continue;
    // Strip trailing single-line comments to avoid false matches in comments.
    const codeLine = rawLine.replace(/\/\/.*$/, '');
    METHOD_CALL_RAW_EQ_RE.lastIndex = 0;
    let m;
    while ((m = METHOD_CALL_RAW_EQ_RE.exec(codeLine)) !== null) {
      const lhs = m[1].trim();
      const op = m[2];
      const rhs = m[3].trim();
      if (PRIMITIVE_METHOD_RE.test(lhs) || PRIMITIVE_METHOD_RE.test(rhs)) continue;
      const expr = `${lhs} ${op} ${rhs}`;
      const key = `${filePath}::${expr}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let lineNo = null;
      if (fullLines.length > 0) {
        const trimmed = rawLine.trim();
        const idx = fullLines.findIndex((fl) => fl.trim() === trimmed || fl.includes(expr));
        if (idx >= 0) lineNo = idx + 1;
      }
      hits.push({ path: filePath, line: lineNo, expr, op });
    }
  }
  return hits;
}

/**
 * Scan a pre-packed workspace diff (tracked unified diffs + numbered new-file sections)
 * for raw `==`/`!=` method-return comparisons in production files that use semantic equality.
 */
export function findSemanticEqualityCandidatesInDiff(diffText, { maxHits = 6 } = {}) {
  if (typeof diffText !== 'string' || !diffText.trim()) return [];
  const files = new Map(); // path -> { allLines: string[], added: Array<{ line: number|null, text: string }> }
  let currentPath = null;
  let currentLine = null;
  let mode = null; // 'diff' | 'newfile'

  for (const line of diffText.split(/\r?\n/)) {
    const newFileMatch = /^\+\+\+ new-file: (.+?) \(\d+ lines\)$/.exec(line);
    if (newFileMatch) {
      currentPath = newFileMatch[1].trim();
      mode = 'newfile';
      currentLine = null;
      if (!files.has(currentPath)) files.set(currentPath, { allLines: [], added: [] });
      continue;
    }
    const diffBMatch = /^\+\+\+ b\/(.+)$/.exec(line);
    if (diffBMatch) {
      currentPath = diffBMatch[1].trim();
      mode = 'diff';
      currentLine = null;
      if (!files.has(currentPath)) files.set(currentPath, { allLines: [], added: [] });
      continue;
    }
    if (line.startsWith('diff --git ')) {
      currentPath = null;
      mode = null;
      currentLine = null;
      continue;
    }
    if (!currentPath) continue;
    const entry = files.get(currentPath);

    if (mode === 'newfile') {
      const numMatch = /^(\d+): (.*)$/.exec(line);
      if (numMatch) {
        const ln = Number.parseInt(numMatch[1], 10);
        entry.allLines.push(numMatch[2]);
        entry.added.push({ line: ln, text: numMatch[2] });
      }
      continue;
    }

    const hunkMatch = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunkMatch) {
      currentLine = Number.parseInt(hunkMatch[1], 10);
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      const text = line.slice(1);
      entry.allLines.push(text);
      entry.added.push({ line: currentLine, text });
      if (currentLine !== null) currentLine += 1;
    } else if (line.startsWith(' ')) {
      entry.allLines.push(line.slice(1));
      if (currentLine !== null) currentLine += 1;
    }
  }

  const hits = [];
  const seen = new Set();
  for (const [filePath, entry] of files.entries()) {
    if (!isProductionSourcePath(filePath)) continue;
    const allText = entry.allLines.join('\n');
    if (!SEMANTIC_EQ_METHOD_RE.test(allText)) continue;
    for (const item of entry.added) {
      if (isCommentOnlyLine(item.text)) continue;
      const codeLine = item.text.replace(/\/\/.*$/, '');
      METHOD_CALL_RAW_EQ_RE.lastIndex = 0;
      let m;
      while ((m = METHOD_CALL_RAW_EQ_RE.exec(codeLine)) !== null) {
        const lhs = m[1].trim();
        const op = m[2];
        const rhs = m[3].trim();
        if (PRIMITIVE_METHOD_RE.test(lhs) || PRIMITIVE_METHOD_RE.test(rhs)) continue;
        const expr = `${lhs} ${op} ${rhs}`;
        const key = `${filePath}::${expr}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({ path: filePath, line: item.line, expr, op });
        if (hits.length >= maxHits) return hits;
      }
    }
  }
  return hits;
}

export function formatBuilderSemanticEqualityNote(hits) {
  if (!Array.isArray(hits) || hits.length === 0) return null;
  const shown = hits
    .slice(0, 3)
    .map((h) => `${h.path}${h.line ? `:${h.line}` : ''} (\`${h.expr}\`)`)
    .join(', ');
  return `[semantic-equality-audit] Added raw ==/!= comparison on method-return values at ${shown} in a file that uses semantic equality (.Equals/.Equal/.equals). Verify whether composite or interface values can panic or fail under ==/!= here instead of semantic equality, and verify a test actually reaches this branch without short-circuiting on an earlier return.`;
}

export function formatReviewerSemanticEqualityHints(hits) {
  if (!Array.isArray(hits) || hits.length === 0) return null;
  const lines = hits.slice(0, 4).map(
    (h) => `- ${h.path}${h.line ? `:${h.line}` : ''}: \`${h.expr}\` (file also uses semantic .Equals/.Equal/.equals)`,
  );
  return [
    '<deterministic_review_hints>',
    'Check each added raw ==/!= comparison below for (1) runtime panics or identity bugs on composite/non-primitive values where semantic equality is required, and (2) whether existing/new tests actually execute that branch rather than short-circuiting on an earlier return:',
    ...lines,
    '</deterministic_review_hints>',
  ].join('\n');
}
