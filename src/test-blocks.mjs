const RE_TEST_FN_START =
  /^(?:\s*(?:export\s+)?(?:it|test|describe\.each)\s*\(\s*['"`]([^'"`]{2,120})['"`]|\s*def\s+(test_[A-Za-z0-9_]+)\s*\(|\s*func\s+(Test[A-Za-z0-9_]+)\s*\(|\s*(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(|\s*test\s+"([^"]{2,120})"\s+do\b)/;

/**
 * Partition a test source file into individual `{ name, body }` blocks so co-occurrence
 * is measured WITHIN a single test execution rather than across separate unit tests in the same file.
 */
export function splitIntoTestBlocks(sourceText, filePath = '') {
  if (typeof sourceText !== 'string' || !sourceText.trim()) return [];
  const isRust = String(filePath).endsWith('.rs');
  const lines = sourceText.split(/\r?\n/);
  const blocks = [];
  let current = null;
  let pendingRustTestAttr = false;

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (isRust && /^\s*#\[(?:\w+::)*test\b/.test(ln)) {
      pendingRustTestAttr = true;
      continue;
    }
    const m = RE_TEST_FN_START.exec(ln);
    const fnName = m && (m[1] || m[2] || m[3] || (isRust && pendingRustTestAttr ? m[4] : null) || m[5]);
    if (fnName) {
      pendingRustTestAttr = false;
      if (current) blocks.push({ name: current.name, body: current.lines.join('\n') });
      current = { name: fnName, lines: [ln] };
      continue;
    }
    if (isRust && ln.trim() && !ln.trim().startsWith('#[') && !ln.trim().startsWith('//')) {
      pendingRustTestAttr = false;
    }
    if (current) {
      current.lines.push(ln);
    }
  }
  if (current) blocks.push({ name: current.name, body: current.lines.join('\n') });
  return blocks;
}
