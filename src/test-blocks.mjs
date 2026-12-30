const RE_TEST_FN_START =
  /^(?:\s*(?:export\s+)?(?:it|test|describe\.each)\s*\(\s*['"`]([^'"`]{2,120})['"`]|\s*(?:async\s+)?def\s+(test_[A-Za-z0-9_]+)\s*\(|\s*func\s+(Test[A-Za-z0-9_]+)\s*\(|\s*(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(|\s*test\s+"([^"]{2,120})"\s+do\b)/;
const RE_JAVA_TEST_ATTR = /^\s*(?:@(?:Test|ParameterizedTest|RepeatedTest)\b(?:\([^)]*\))?|\[(?:Test|TestCase|TestMethod|Fact|Theory)\b[^\]]*\])/;
const RE_JAVA_TEST_METHOD = /^\s*(?:public\s+|protected\s+|private\s+)?(?:(?:final|async|suspend)\s+)?(?:void|Task|fun)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;

/**
 * Partition a test source file into individual `{ name, body }` blocks so co-occurrence
 * is measured WITHIN a single test execution rather than across separate unit tests in the same file.
 */
export function splitIntoTestBlocks(sourceText, filePath = '') {
  if (typeof sourceText !== 'string' || !sourceText.trim()) return [];
  const pathStr = String(filePath);
  const isRust = pathStr.endsWith('.rs');
  const isJavaLike = /\.(?:java|kt|cs)$/i.test(pathStr) || /@(?:Test|ParameterizedTest)\b/.test(sourceText);
  const lines = sourceText.split(/\r?\n/);
  const blocks = [];
  let current = null;
  let pendingRustTestAttr = false;
  let pendingJavaTestAttr = false;

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    // A Python helper, decorator or class can appear between two test methods.
    // Nested declarations still belong to the enclosing test.
    if (current?.pythonIndent != null && /^\s*(?:@|class\s+|(?:async\s+)?def\s+)/.test(ln)) {
      if (ln.search(/\S/) > current.pythonIndent) {
        current.lines.push(ln);
        continue;
      }
      blocks.push({ name: current.name, body: current.lines.join('\n') });
      current = null;
    }
    if (isRust && /^\s*#\[(?:\w+::)*test\b/.test(ln)) {
      pendingRustTestAttr = true;
      continue;
    }
    const attr = isJavaLike && RE_JAVA_TEST_ATTR.exec(ln);
    if (attr) pendingJavaTestAttr = true;
    const m = RE_TEST_FN_START.exec(ln);
    const javaMatch = isJavaLike && pendingJavaTestAttr ? RE_JAVA_TEST_METHOD.exec(attr ? ln.slice(attr[0].length) : ln) : null;
    const fnName =
      (m && (m[1] || m[2] || m[3] || (isRust && pendingRustTestAttr ? m[4] : null) || m[5])) ||
      (javaMatch ? javaMatch[1] : null);
    if (fnName) {
      pendingRustTestAttr = false;
      pendingJavaTestAttr = false;
      if (current) blocks.push({ name: current.name, body: current.lines.join('\n') });
      current = { name: fnName, lines: [ln] };
      if (m?.[2]) current.pythonIndent = ln.search(/\S/);
      continue;
    }
    if (isRust && ln.trim() && !ln.trim().startsWith('#[') && !ln.trim().startsWith('//')) {
      pendingRustTestAttr = false;
    }
    if (attr) continue;
    if (isJavaLike && ln.trim() && !ln.trim().startsWith('@') && !ln.trim().startsWith('//') && !ln.trim().startsWith('*')) {
      pendingJavaTestAttr = false;
    }
    if (current) {
      current.lines.push(ln);
    }
  }
  if (current) blocks.push({ name: current.name, body: current.lines.join('\n') });
  return blocks;
}
