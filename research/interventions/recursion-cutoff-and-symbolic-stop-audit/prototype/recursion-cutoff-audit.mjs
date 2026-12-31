// Study 18: Recursion Cutoff Inflation & Symbolic Stop-Condition Audit
// QuickJS-safe, 100% self-contained, zero LLM calls, zero hardcoded benchmark identifiers.
// Operates strictly as a pre-F0 1-bullet first-green advisory or $0 isolated-reviewer audit block
// (0 mandatory builder finish-refusal holds).
//
// Two structural $0 triggers:
//   1. `repair_threshold_inflation`:
//      Between `beforePatchText` (F0 / prior snapshot) and `afterPatchText` (current revision),
//      a numeric recursion/step/stack/depth cap constant increases by `>= 3x` (e.g. `80 -> 5000`,
//      `2000 -> 500000`) without an accompanying new shallow-terminating recursive negative-control test.
//   2. `recursive_budget_missing_shallow_stop_control`:
//      A patch introduces a recursive AST/type/graph depth/step simulator containing BOTH a hardcoded
//      internal numeric cutoff (`>= 20`, e.g. `steps > 2000`, `stack.length > 80`, `MAX_STEPS = 500`)
//      AND a configurable budget enforcement check (`depth > budget` / `maxDepth`), while changed tests
//      lack a shallow concrete terminating recursive negative control explicitly asserting zero
//      overflow/budget diagnostics.

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$/i;

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;
  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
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

/**
 * Extract numeric recursion/step/stack/depth cutoff constants keyed by `(file, guardKey)`.
 * Ignores small thresholds (< 20) and unrelated byte/HTTP/port constants.
 */
export function extractNumericCutoffGuards(prodFiles) {
  const guards = new Map(); // `${file}::${key}` -> max numeric value seen
  const patterns = [
    // Comparisons: `ctx.steps > 2000`, `stack.length >= 80`, `depth > 100`, `len(stack) > 80`
    /\b((?:[a-zA-Z_][a-zA-Z0-9_]*\.)?(?:steps|stepCount|stack\.length|stack|depth|recursionDepth|iterCount|iterations|hops))\s*(?:>=|>|<=|<)\s*(\d[\d_]*)\b/g,
    /\blen\s*\(\s*((?:[a-zA-Z_][a-zA-Z0-9_]*)?(?:stack|path|chain|visiting)[a-zA-Z0-9_]*)\s*\)\s*(?:>=|>)\s*(\d[\d_]*)\b/gi,
    // Named constant declarations: `MAX_DEPTH = 80`, `maxSteps = 2000`, `const MAX_RECURSION_STEPS: usize = 2000`
    /\b((?:MAX|DEFAULT)_[A-Z0-9_]*(?:DEPTH|STEPS?|STACK|RECURSION|ITER(?:ATIONS?)?|LIMIT)|max(?:Depth|Steps|Stack|Recursion|Iterations)|stepLimit|stackLimit|recursionLimit)\b\s*(?::[^=\n]{1,24})?=\s*(\d[\d_]*)\b/g,
  ];

  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added);
    for (const re of patterns) {
      re.lastIndex = 0;
      for (const m of clean.matchAll(re)) {
        const key = m[1].trim();
        const val = Number(m[2].replace(/_/g, ''));
        if (!Number.isFinite(val) || val < 20) continue;
        // Skip byte/size/timeout/status constants
        if (/(?:byte|size|timeout|ms|sec|port|status|http|buffer)/i.test(key)) continue;
        const mapKey = `${pf.path}::${key}`;
        const prev = guards.get(mapKey);
        if (prev === undefined || val > prev) guards.set(mapKey, val);
      }
    }
  }
  return guards;
}

const SHALLOW_RECURSIVE_TEST_RE =
  /(?:shallow|terminat|base_?case|concrete_?rec|bounded_?rec|valid_?rec|small_?rec|depth_?within|within_?budget|below_?budget|under_?limit)/i;

const ZERO_DIAGNOSTIC_ASSERT_RE =
  /(?:toHaveLength\s*\(\s*0\s*\)|\.length\s*(?:===|==)\s*0\b|\blen\s*\([^)]*(?:diag|err|viol|issue|warn)[^)]*\)\s*==\s*0\b|assertEqual\s*\([^)]*(?:diag|err|viol|len\()[^)]*,\s*(?:0|\[\s*\])\s*\)|assert_eq!\s*\([^)]*,\s*(?:0|vec!\[\])\s*\)|==\s*\[\s*\]|\.is_empty\s*\(\s*\)|diagnostics\s*==\s*\[\s*\])/i;

// The executable workspaces bind the diagnostic list to `shallow`.
const SHALLOW_ZERO_ASSERT_RE =
  /\bassert\.equal\s*\(\s*shallow\.length\s*,\s*0\s*[,)]|\bassert\s+len\s*\(\s*shallow\s*\)\s*==\s*0\b/;

function hasShallowTerminatingZeroDiagTest(testFiles) {
  for (const tf of testFiles) {
    const clean = stripCommentsAndStrings(tf.added);
    if (SHALLOW_ZERO_ASSERT_RE.test(clean)) return true;
    const norm = clean.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
    if (SHALLOW_RECURSIVE_TEST_RE.test(norm) && ZERO_DIAGNOSTIC_ASSERT_RE.test(clean)) {
      return true;
    }
    // Also credit explicit recursive test asserting zero diagnostics/errors alongside a positive depth/budget test
    if (/\brecurs/i.test(norm) && ZERO_DIAGNOSTIC_ASSERT_RE.test(clean) && /\b(?:budget|depth|limit|overflow|exceed)/i.test(norm)) {
      return true;
    }
  }
  return false;
}

/**
 * Detect whether production diff introduces a recursive AST/type/graph depth/step budget simulator
 * with a hardcoded internal numeric step/stack cutoff (distinguished from direct streaming parser guards
 * that compare only against caller-configured limits without hardcoded internal simulator cutoffs!).
 */
function findRecursiveBudgetSimulators(prodFiles) {
  const hits = [];
  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added);
    const guards = extractNumericCutoffGuards([pf]);
    if (guards.size === 0) continue;

    // Require BOTH:
    //  (a) a hardcoded internal simulator cutoff (`steps`, `stack`, `recursion`, `iter`, `stepLimit`, `stackLimit`), AND
    //  (b) a recursive expansion/depth/simulation function + configurable budget threshold enforcement!
    const internalCutoffs = [...guards.entries()].filter(([k]) =>
      /(?:steps?|stack|recursion|iter|expand|sim)/i.test(k.split('::')[1] || ''),
    );
    if (internalCutoffs.length === 0) continue;

    const hasBudgetEnforcement =
      /\b(?:max[A-Z][A-Za-z0-9_]*Depth|max_?(?:type|ast|instantiation|recursion)_?depth|depthBudget|recursionBudget|depth_?limit|depth\s*>\s*[a-zA-Z0-9_.]*(?:budget|limit|max))/i.test(clean);
    const hasRecursiveSim =
      /\b(?:function|def|fn|func)\s+([a-zA-Z_][a-zA-Z0-9_]*(?:Depth|Expand|Sim|Eval|Resolve|Type|Walk|Check)[a-zA-Z0-9_]*)\s*\([\s\S]{0,1200}\b\1\s*\(/i.test(clean) ||
      /\b(?:subst|substitution|stack\.includes|stack\.append|visiting|in_progress)\b/i.test(clean);

    if (hasBudgetEnforcement && hasRecursiveSim) {
      hits.push({
        file: pf.path,
        cutoffs: internalCutoffs.map(([k, v]) => `${k.split('::')[1]}=${v}`),
      });
    }
  }
  return hits;
}

/**
 * Main $0 detector for Study 18.
 * Accepts:
 *   - `{ patchText }` (single-revision check, e.g. F0)
 *   - `{ beforePatchText, afterPatchText }` (repair-delta check, e.g. F0 -> final cutoff inflation!)
 *   - OR `{ prodFiles, testFiles, beforeProdFiles }`
 */
export function detectRecursionCutoffAndSymbolicStop({
  patchText = '',
  beforePatchText = '',
  afterPatchText = '',
  prodFiles = null,
  testFiles = null,
  beforeProdFiles = null,
} = {}) {
  const effectivePatch = afterPatchText || patchText;
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(effectivePatch);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  let beforeProd = beforeProdFiles;
  if (!beforeProd && beforePatchText) {
    beforeProd = parseUnifiedPatch(beforePatchText).filter((f) => !f.isTest);
  }

  const hasShallowControl = hasShallowTerminatingZeroDiagTest(tests);
  const findings = [];

  // Trigger 1: `repair_threshold_inflation` (>= 3x increase in numeric recursion/step/stack/depth cap!)
  if (beforeProd && beforeProd.length > 0) {
    const beforeGuards = extractNumericCutoffGuards(beforeProd);
    const afterGuards = extractNumericCutoffGuards(prod);
    const inflations = [];

    for (const [mapKey, afterVal] of afterGuards.entries()) {
      const beforeVal = beforeGuards.get(mapKey);
      if (beforeVal !== undefined && beforeVal > 0 && afterVal >= beforeVal * 3) {
        const [file, guardKey] = mapKey.split('::');
        inflations.push({ file, guardKey, beforeVal, afterVal, ratio: Number((afterVal / beforeVal).toFixed(1)) });
      }
    }

    if (inflations.length > 0 && !hasShallowControl) {
      const desc = inflations.map((x) => `\`${x.file}\` (\`${x.guardKey}\`: ${x.beforeVal} -> ${x.afterVal}, ${x.ratio}x)`).join(', ');
      findings.push({
        trigger: 'repair_threshold_inflation',
        inflations,
        bullet: `[recursion-cutoff-and-symbolic-stop-audit:repair_threshold_inflation] Numeric recursion/step cutoff inflated by >= 3x without a shallow concrete terminating test: ${desc}. Multiplying fixed cutoffs masks an unresolved symbolic base/stop condition instead of fixing termination; resolve concrete base-case values (e.g., tuple/list lengths or counters) and add a shallow terminating recursive test (actual depth << budget) asserting 0 overflow diagnostics.`,
      });
    }
  }

  // Trigger 2: `recursive_budget_missing_shallow_stop_control`
  const simulators = findRecursiveBudgetSimulators(prod);
  if (simulators.length > 0 && !hasShallowControl) {
    const desc = simulators.map((s) => `\`${s.file}\` (${s.cutoffs.slice(0, 2).join(', ')})`).join(', ');
    findings.push({
      trigger: 'recursive_budget_missing_shallow_stop_control',
      simulators,
      bullet: `[recursion-cutoff-and-symbolic-stop-audit:recursive_budget_missing_shallow_stop_control] Recursive depth/step budget evaluator added in ${desc}, but tests lack a shallow concrete terminating recursive negative control (1 <= actual depth << configured budget) explicitly asserting 0 overflow/budget diagnostics alongside an exceeding deep case. Verify concrete symbolic base cases terminate at true shallow depth rather than hitting the internal cutoff.`,
    });
  }

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
