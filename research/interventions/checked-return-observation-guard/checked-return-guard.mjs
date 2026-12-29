// $0-LLM (<3ms) Schuler-Zeller Checked-Return & Unasserted-Observation Guard.
//
// Detects passing test runs (`exitCode === 0`, 0 failures) where a test case invokes an
// imported module under test, captures or logs its returned value (`console.log`, local
// binding), and asserts at most liveness / existence / type-shape (`assert.ok(res)`,
// `assert.doesNotThrow(...)`, `typeof res.field === 'string'`, `res !== null`) without
// asserting any concrete value or classification on the returned result.
//
// Surfaces the exact weak test location alongside any non-runner stdout lines printed
// during the passing run so `Exit code 0` habit capture does not mask an unasserted
// wrong return value, while remaining completely silent on:
//   1. failing test runs (`exitCode !== 0` or visible test failures),
//   2. non-test commands (`tsc --noEmit`, linters, builds),
//   3. void / side-effect `doesNotThrow` tests that neither capture nor print a return value,
//   4. tests that log `console.log(res)` alongside at least one concrete value assertion.

const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/.+\.(?:test|spec)\.[cm]?[jt]sx?$|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const TEST_CMD_RE = /\b(?:node\s+(?:--test\b|[^\s|;&]*\.(?:test|spec)\.[cm]?[jt]s)|npm\s+(?:test|run\s+test)\b|pnpm\s+(?:test|run\s+test)\b|yarn\s+test\b|npx\s+(?:vitest|jest|tsx\s+--test)\b)/i;
const TYPECHECK_OR_LINT_RE = /\b(?:tsc\b|eslint\b|biome\b|prettier\b)/i;

const IGNORED_CALLEES = new Set([
  'test', 'it', 'describe', 'before', 'after', 'beforeEach', 'afterEach',
  'assert', 'expect', 'ok', 'equal', 'strictEqual', 'deepEqual', 'deepStrictEqual',
  'notEqual', 'notStrictEqual', 'doesNotThrow', 'doesNotReject', 'throws', 'rejects',
  'log', 'info', 'warn', 'error', 'dir', 'debug', 'stringify', 'parse',
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Map', 'Set', 'Date', 'Math', 'RegExp', 'Promise',
  'structuredClone',
]);

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lineAtOffset(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Extract imported local identifiers coming from relative SUT modules (excluding test helpers).
 */
export function extractSutImports(source) {
  const imports = new Set();
  const importRe = /^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/gm;
  let m;
  while ((m = importRe.exec(source)) !== null) {
    const [, clause, specifier] = m;
    if (!specifier.startsWith('.')) continue;
    if (/(?:^|\/)(?:helpers?|fixtures?|test-utils?)(?:\.[cm]?[jt]s)?$/i.test(specifier)) continue;

    const named = /\{([^}]+)\}/.exec(clause);
    if (named) {
      for (const raw of named[1].split(',')) {
        const part = raw.trim();
        if (!part) continue;
        const asMatch = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
        if (asMatch) {
          const local = asMatch[2] || asMatch[1];
          if (!IGNORED_CALLEES.has(local)) imports.add(local);
        }
      }
    }
    const defMatch = /^([A-Za-z_$][\w$]*)(?:\s*,|$)/.exec(clause.trim());
    if (defMatch && !IGNORED_CALLEES.has(defMatch[1])) {
      imports.add(defMatch[1]);
    }
  }
  return imports;
}

/**
 * Extract top-level or nested `test('name', ... { ... })` / `it('name', ... { ... })` blocks.
 */
export function extractTestBlocks(source) {
  const blocks = [];
  const headRe = /\b(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\r\n])*)\1\s*,/g;
  let m;
  while ((m = headRe.exec(source)) !== null) {
    const name = m[2];
    const startLine = lineAtOffset(source, m.index);
    let i = m.index + m[0].length;
    // Scan forward to the callback body `{` before matching closing `)`.
    let parenDepth = 1;
    let bodyStart = -1;
    let quote = null;
    while (i < source.length && parenDepth > 0) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')') {
        parenDepth -= 1;
      } else if (ch === '{' && parenDepth === 1) {
        bodyStart = i;
        break;
      }
      i += 1;
    }
    if (bodyStart === -1) continue;

    let braceDepth = 1;
    let j = bodyStart + 1;
    quote = null;
    while (j < source.length && braceDepth > 0) {
      const ch = source[j];
      if (quote) {
        if (ch === '\\') j += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '/' && source[j + 1] === '/') {
        while (j < source.length && source[j] !== '\n') j += 1;
        continue;
      } else if (ch === '/' && source[j + 1] === '*') {
        j += 2;
        while (j < source.length - 1 && !(source[j] === '*' && source[j + 1] === '/')) j += 1;
        j += 1;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth -= 1;
      }
      j += 1;
    }
    if (braceDepth === 0) {
      blocks.push({
        name,
        startLine,
        endLine: lineAtOffset(source, j),
        body: source.slice(bodyStart + 1, j - 1),
      });
    }
  }
  return blocks;
}

function stripComments(code) {
  return String(code ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\r\n]*/g, ' ');
}

function hasStrongValueAssertionOnVar(cleanBody, varName) {
  const v = escapeRe(varName);
  const vRef = new RegExp(`\\b${v}\\b`);

  // Check statement by statement so `typeof res.x === 'string'` is distinguished from `res.x === 'deny'`.
  const statements = cleanBody.split(/[;\n]+/);
  for (const rawStmt of statements) {
    const stmt = rawStmt.trim();
    if (!stmt || !vRef.test(stmt)) continue;

    // 1. Concrete value/deep equality assertions (`assert.equal`, `strictEqual`, `deepEqual`, `deepStrictEqual`, `match`)
    const eqAssertRe = /\bassert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual|match)\s*\(([\s\S]*)\)/;
    const eqM = eqAssertRe.exec(stmt);
    if (eqM) {
      const argsText = eqM[1];
      // `assert.equal(typeof res.field, 'string')` or `assert.equal(res !== null, true)` is shape-only, NOT value coverage!
      const isTypeofOnly = new RegExp(`^\\s*typeof\\s+${v}(?:\\.[\\w$]+|\\[[^\\]]+\\])*\\s*,`).test(argsText);
      const isNullCheckOnly = new RegExp(`^\\s*${v}\\s*(?:!==?|===?)\\s*(?:null|undefined)\\s*,`).test(argsText);
      if (!isTypeofOnly && !isNullCheckOnly) return true;
    }

    // 2. `assert.ok(...)` or `assert(...)` with a concrete value comparison (`===`, `!==` against non-null/undefined, `<`, `>`, `<=`, `>=`, `.includes(`, regex `.test(`)
    const okAssertRe = /\bassert(?:\s*\.\s*ok)?\s*\(([\s\S]*)\)/;
    const okM = okAssertRe.exec(stmt);
    if (okM) {
      const expr = okM[1].trim();
      const withoutTypeof = expr.replace(new RegExp(`typeof\\s+${v}(?:\\.[\\w$]+)?\\s*===?\\s*['"][^'"]+['"]`, 'g'), '');
      const withoutNullish = withoutTypeof
        .replace(new RegExp(`\\b${v}(?:\\.[\\w$]+)?\\s*[!=]==?\\s*(?:null|undefined)\\b`, 'g'), '')
        .replace(new RegExp(`['"][\\w$]+['"]\\s+in\\s+${v}\\b`, 'g'), '')
        .replace(new RegExp(`Array\\.isArray\\(\\s*${v}(?:\\.[\\w$]+)?\\s*\\)`, 'g'), '');
      if (
        vRef.test(withoutNullish) &&
        (/(?:===|==|!==|!=|<=|>=|<|>)/.test(withoutNullish) || /\.(?:includes|startsWith|endsWith|test)\s*\(/.test(withoutNullish))
      ) {
        return true;
      }
    }

    // 3. `expect(res.field).toBe / toEqual / toStrictEqual / toMatch / toContain`
    if (
      new RegExp(`\\bexpect\\s*\\([^)]*\\b${v}\\b[^)]*\\)\\s*(?:\\.not)?\\s*\\.\\s*(?:toBe|toEqual|toStrictEqual|toMatch|toMatchObject|toContain|toBeGreaterThan|toBeLessThan)\\s*\\(`).test(stmt)
    ) {
      const isTypeofExpect = new RegExp(`\\bexpect\\s*\\(\\s*typeof\\s+${v}`).test(stmt);
      if (!isTypeofExpect) return true;
    }

    // 4. Explicit guard throw (`if (res.field !== 'expected') throw new Error(...)`)
    if (
      /\bthrow\s+new\s+\w*Error\b/.test(stmt) &&
      new RegExp(`\\b${v}\\.[\\w$]+\\s*(?:!==|!=|===|==|<|>)`).test(stmt)
    ) {
      return true;
    }
  }
  return false;
}

function classifyWeakObservationOnVar(cleanBody, varName) {
  const v = escapeRe(varName);
  const printed = new RegExp(`\\bconsole\\s*\\.\\s*(?:log|info|dir|debug|table)\\s*\\([\\s\\S]*?\\b${v}\\b`).test(cleanBody);
  const weakKinds = [];
  if (/\bassert\s*\.\s*doesNot(?:Throw|Reject)\s*\(/.test(cleanBody)) weakKinds.push('doesNotThrow');
  if (new RegExp(`\\bassert(?:\\s*\\.\\s*ok)?\\s*\\(\\s*${v}(?:\\s*&&[^)]*)?\\s*\\)`).test(cleanBody)) weakKinds.push('assert.ok');
  if (new RegExp(`\\bassert\\s*\\.\\s*not(?:Strict)?Equal\\s*\\(\\s*${v}\\s*,\\s*(?:null|undefined)\\s*\\)`).test(cleanBody)) weakKinds.push('notNull');
  if (new RegExp(`typeof\\s+${v}(?:\\.[\\w$]+)?`).test(cleanBody)) weakKinds.push('typeof');
  if (new RegExp(`['"][\\w$]+['"]\\s+in\\s+${v}\\b`).test(cleanBody)) weakKinds.push('key-in');
  if (new RegExp(`\\bexpect\\s*\\(\\s*${v}\\s*\\)\\s*\\.\\s*(?:toBeDefined|toBeTruthy)\\s*\\(`).test(cleanBody)) weakKinds.push('toBeDefined');
  return { printed, weakKinds };
}

/**
 * Inspect a single test file for test blocks that call an imported SUT function and
 * capture or print its returned value without any concrete value assertion.
 */
export function analyzeTestFileForUncheckedReturns(filePath, content) {
  if (!TEST_FILE_RE.test(filePath)) return [];
  const sutFns = extractSutImports(content);
  if (sutFns.size === 0) return [];

  const blocks = extractTestBlocks(content);
  const findings = [];

  for (const block of blocks) {
    const clean = stripComments(block.body);
    // Negative error-contract tests (`assert.throws` / `assert.rejects`) test throwing, not return values.
    if (/\bassert\s*\.\s*(?:throws|rejects)\s*\(/.test(clean)) continue;

    for (const fn of sutFns) {
      const fnEsc = escapeRe(fn);
      // Match `const res = await fn(...)` or `res = fn(...)`
      const assignRe = new RegExp(`\\b(?:(?:const|let|var)\\s+)?([A-Za-z_$][\\w$]*)\\s*=\\s*(?:await\\s+)?${fnEsc}\\s*\\(`, 'g');
      let am;
      let matchedBinding = false;
      while ((am = assignRe.exec(clean)) !== null) {
        matchedBinding = true;
        const varName = am[1];
        if (hasStrongValueAssertionOnVar(clean, varName)) continue;
        const { printed, weakKinds } = classifyWeakObservationOnVar(clean, varName);
        if (printed || weakKinds.length > 0 || !/\b(?:assert|expect)\b/.test(clean)) {
          findings.push({
            filePath,
            testName: block.name,
            line: block.startLine,
            callee: fn,
            binding: varName,
            printed,
            weakPredicates: weakKinds,
          });
          break;
        }
      }

      if (!matchedBinding) {
        // Direct inline `console.log(fn(...))` or `assert.ok(fn(...))` without variable binding
        const directPrint = new RegExp(`\\bconsole\\s*\\.\\s*(?:log|info|dir|debug)\\s*\\([\\s\\S]*?\\b${fnEsc}\\s*\\(`).test(clean);
        const directWeakOk = new RegExp(`\\bassert(?:\\s*\\.\\s*ok)?\\s*\\(\\s*(?:await\\s+)?${fnEsc}\\s*\\([^)]*\\)\\s*\\)`).test(clean);
        const directStrongEq = new RegExp(`\\bassert\\s*\\.\\s*(?:equal|strictEqual|deepEqual|deepStrictEqual)\\s*\\([\\s\\S]*?\\b${fnEsc}\\s*\\(`).test(clean);
        if ((directPrint || directWeakOk) && !directStrongEq) {
          findings.push({
            filePath,
            testName: block.name,
            line: block.startLine,
            callee: fn,
            binding: null,
            printed: directPrint,
            weakPredicates: directWeakOk ? ['assert.ok'] : [],
          });
        }
      }
    }
  }
  return findings;
}

/**
 * Extract non-runner diagnostic stdout lines printed by `console.log` during a passing `node --test` run.
 */
export function extractPrintedStdoutLines(stdout, maxLines = 3) {
  const lines = String(stdout ?? '').split(/\r?\n/);
  const kept = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // Strip TAP diagnostic `# ` prefix only when it is user console.log (not TAP summary counters).
    const tapContent = trimmed.startsWith('# ') ? trimmed.slice(2).trim() : trimmed;
    if (
      /^(?:TAP version \d+|1\.\.\d+|ok \d+|not ok \d+|Subtest:|tests \d+|suites \d+|pass \d+|fail \d+|cancelled \d+|skipped \d+|todo \d+|duration_ms\b)/i.test(tapContent)
    ) {
      continue;
    }
    if (/^[✔✖▶ℹ✓✕-]/.test(trimmed)) continue;
    if (/^>\s+\S+@\S+\s+test\b|^>\s+node\s+--test\b/.test(trimmed)) continue;
    kept.push(tapContent.length > 220 ? `${tapContent.slice(0, 217)}...` : tapContent);
    if (kept.length >= maxLines) break;
  }
  return kept;
}

/**
 * Evaluate a completed command result and build a $0-LLM `[modulator: unchecked-return-observation]`
 * diagnostic when a passing test run contains oracle-free return observations.
 */
export function evaluateCheckedReturnRun({
  command,
  stdout,
  exitCode,
  workspaceFiles,
  candidateTestPaths = null,
  arm = 'schuler-checked-return-guard',
}) {
  if (arm !== 'schuler-checked-return-guard') {
    return { triggered: false, findings: [], printedLines: [], note: null };
  }
  const cmd = String(command ?? '').trim();
  if (exitCode !== 0 || !TEST_CMD_RE.test(cmd) || TYPECHECK_OR_LINT_RE.test(cmd)) {
    return { triggered: false, findings: [], printedLines: [], note: null };
  }
  const outText = String(stdout ?? '');
  if (/(?:^|\n)\s*(?:✖|not ok\s+\d+|ℹ\s+fail\s+[1-9])/m.test(outText)) {
    return { triggered: false, findings: [], printedLines: [], note: null };
  }

  const allPaths = candidateTestPaths && candidateTestPaths.length > 0
    ? candidateTestPaths
    : Object.keys(workspaceFiles ?? {}).filter((p) => TEST_FILE_RE.test(p)).sort();

  const findings = [];
  for (const path of allPaths) {
    const content = workspaceFiles?.[path];
    if (typeof content !== 'string') continue;
    findings.push(...analyzeTestFileForUncheckedReturns(path, content));
  }

  if (findings.length === 0) {
    return { triggered: false, findings: [], printedLines: [], note: null };
  }

  const printedLines = extractPrintedStdoutLines(outText, 3);
  const bullets = findings.slice(0, 3).map((f) => {
    const weakDesc = f.weakPredicates.length > 0
      ? `checks only ${f.weakPredicates.join(' / ')}`
      : 'makes 0 value assertions on the return value';
    return `- ${f.filePath}:L${f.line} (${JSON.stringify(f.testName)}) calls \`${f.callee}(...)\` and ${weakDesc}, without asserting concrete returned fields or classifications.`;
  });

  const parts = [
    `[modulator: unchecked-return-observation] This passing test run contains ${findings.length} test case${findings.length === 1 ? '' : 's'} that observe${findings.length === 1 ? 's' : ''} a return value without asserting its concrete outcome:`,
    ...bullets,
  ];
  if (printedLines.length > 0) {
    parts.push(
      'Observed stdout printed during the passing run (unverified by any value assertion):',
      ...printedLines.map((l) => `  ${l}`),
    );
  }
  parts.push(
    'Compare the observed return fields above against every clause of the specification before finishing. Fix any discrepancy in the implementation and assert the expected classification/field values explicitly.',
  );

  return {
    triggered: true,
    findings,
    printedLines,
    note: parts.join('\n'),
  };
}
