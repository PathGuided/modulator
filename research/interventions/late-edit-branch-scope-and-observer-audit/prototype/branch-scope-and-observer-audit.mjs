// $0-LLM Pre-Reread Multi-Arm / Constant-Rejection Branch-Scope Audit & Observer-Switch Audit (Study 13).
//
// Directly implements the Wave 5 Charter requirements for Ember OXC `T186`, DS Conan `T207 -> T208`,
// and Jackson `T522` equivalent-assertion negative controls:
//   1. `detectLateEditBranchScopeGap` (`[late-edit-branch-scope-gap]`):
//      - NO `used`/`keep` identifier hardcoding!
//      - Compares a pre-late-edit production snapshot (captured at `F0`, BEFORE `late-spec-recall`,
//        or before a repair round) against the post-edit tree.
//      - Structurally parses conditional / match / switch arms (`if`, `else if`, `elif`, `else`,
//        `match`/`switch` arms) and detects when a late edit:
//          (a) alters `>= 2` distinct arms, OR
//          (b) flips any arm body from a dynamic variable/predicate expression to a constant
//              rejection/discard literal (`false`, `False`, `null`, `None`, `nil`, `Err(...)`),
//        while newly added/edited test blocks exercise fewer arm concepts than were modified in production!
//   2. `detectTestObserverSwitch` (`[test-observer-switched]`):
//      - Extracts observed file paths/filenames (`open`, `read_text`, `readFileSync`, `Path`, `ReadFile`,
//        `read_to_string`, artifact filenames like `app/liba-Target-release.cmake` vs `dep/...`) and
//        owner-role observer tokens (`consumer` vs `dependency`, `app` vs `dep`, `subproject` vs `root`,
//        `client` vs `upstream`) across `FAIL -> PASS` test/probe edits.
//      - Produces `0` false positives on equivalent collection/helper assertion rewrites (`Jackson T522`
//        `List.of(...)` -> `Collections.singletonList(...)`, `Arrays.asList`, `assert_eq!` refactors,
//        local variable renames keeping the same observed file/subject, and added assertions).
//
// QuickJS-bundle safe: pure JS + `splitIntoTestBlocks` (no V8/Node hooks, no subprocesses).

import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const CONSTANT_REJECTION_RE =
  /^(?:return\s+)?(?:false|False|null|None|nil|Err\s*\([^)]*\)|undefined)\s*;?$/;

const STOP_GUARD_TOKENS = new Set([
  'if', 'else', 'elif', 'let', 'const', 'var', 'return', 'true', 'false', 'null', 'none', 'nil',
  'and', 'or', 'not', 'self', 'this', 'options', 'opts', 'cfg', 'config', 'ctx', 'node', 'item',
  'type', 'kind', 'mode', 'flag', 'bool', 'value', 'val', 'result', 'res', 'keep', 'allow',
]);

// Extract structural conditional / match arms (`{ guard, guardTokens, body }`) from JS/TS/Rust/Go/Java/Python
export function extractConditionalArms(code) {
  const src = String(code ?? '').replace(/\r\n/g, '\n');
  const arms = [];

  // 1. Brace-delimited `if (...) { ... }`, `else if (...) { ... }`, `else { ... }` (Rust, JS/TS, Go, Java)
  const braceRe = /\b(else\s+if|if|else)\b(?:\s*\(?([^{\n;]{1,120})\)?)?\s*\{([^{}]{1,400})\}/g;
  for (const m of src.matchAll(braceRe)) {
    const kw = m[1].replace(/\s+/g, ' ');
    const guard = (m[2] || kw).trim().replace(/^\(|\)$/g, '').trim();
    const body = m[3].replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ').trim();
    if (!body) continue;
    arms.push({ kind: kw, guard, guardTokens: tokenizeGuard(guard), body });
  }

  // 2. Python `if ...:` / `elif ...:` / `else:` indented blocks
  if (arms.length === 0 && /^\s*(?:if|elif|else)\b.*:\s*$/m.test(src)) {
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const hm = /^(\s*)(if|elif|else)\b([^:]*):\s*$/.exec(lines[i]);
      if (!hm) continue;
      const baseIndent = hm[1].length;
      const kw = hm[2];
      const guard = (hm[3] || kw).trim();
      const bodyLines = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (!lines[j].trim()) continue;
        const ind = /^(\s*)/.exec(lines[j])[1].length;
        if (ind <= baseIndent) break;
        bodyLines.push(lines[j].replace(/#.*$/, '').trim());
      }
      const body = bodyLines.join(' ').replace(/\s+/g, ' ').trim();
      if (body) arms.push({ kind: kw, guard, guardTokens: tokenizeGuard(guard), body });
    }
  }

  // 3. Rust/TS `match` / `switch` arms (`Pat => expr,`)
  if (arms.length === 0) {
    for (const m of src.matchAll(/^[ \t]*([A-Za-z0-9_:()|.* ]{2,60})\s*=>\s*([^,\n{}]+),?/gm)) {
      const guard = m[1].trim();
      const body = m[2].trim();
      if (guard && body && !/^function\b/.test(guard)) {
        arms.push({ kind: 'match_arm', guard, guardTokens: tokenizeGuard(guard), body });
      }
    }
  }

  return arms;
}

function tokenizeGuard(guard) {
  const words = String(guard ?? '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_GUARD_TOKENS.has(w));
  return [...new Set(words)];
}

// Check whether a test text exercises a guard arm's construct (using semantic words from the guard name!)
function testCoversArm(arm, testText) {
  const lower = String(testText ?? '').toLowerCase();
  // Explicit construct aliases for common AST/branch guard patterns (kept general, not identifier-hardcoded!)
  const expanded = new Set(arm.guardTokens);
  if (expanded.has('decl')) {
    expanded.add('import type');
    expanded.add('declaration');
  }
  if (expanded.has('inline')) {
    expanded.add('{type');
    expanded.add('{ type');
  }
  if (expanded.has('preflight')) expanded.add('options');
  if (expanded.has('pinned')) expanded.add('pin');

  for (const tok of expanded) {
    if (tok.includes(' ')) {
      if (lower.includes(tok)) return true;
    } else if (new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(lower)) {
      return true;
    }
  }
  return false;
}

/**
 * Structural Multi-Arm / Constant-Rejection Branch-Scope Audit (Study 13A):
 * Compares pre-late-edit (`F0` before late-reread OR pre-repair) vs post-edit production code
 * alongside the newly added/edited test text.
 */
export function detectLateEditBranchScopeGap({
  beforeProdCode = '',
  afterProdCode = '',
  addedTestText = '',
  filePath = 'src/module.rs',
} = {}) {
  const beforeArms = extractConditionalArms(beforeProdCode);
  const afterArms = extractConditionalArms(afterProdCode);
  if (beforeArms.length === 0 || afterArms.length === 0) {
    return { triggered: false, reason: 'no_conditional_arms', modifiedArms: [], constantFlips: [], uncoveredArms: [], auditBlock: '' };
  }

  const afterByGuard = new Map(afterArms.map((a) => [`${a.kind}:${a.guard}`, a]));
  const modifiedArms = [];
  const constantFlips = [];

  for (let i = 0; i < beforeArms.length; i += 1) {
    const b = beforeArms[i];
    const a = afterByGuard.get(`${b.kind}:${b.guard}`) || afterArms[i];
    if (!a || b.body === a.body) continue;

    const flippedToConstReject = !CONSTANT_REJECTION_RE.test(b.body) && CONSTANT_REJECTION_RE.test(a.body);
    const entry = {
      kind: b.kind,
      guard: b.guard,
      guardTokens: b.guardTokens,
      beforeBody: b.body,
      afterBody: a.body,
      flippedToConstReject,
    };
    modifiedArms.push(entry);
    if (flippedToConstReject) constantFlips.push(entry);
  }

  if (modifiedArms.length === 0) {
    return { triggered: false, reason: 'no_arm_changes', modifiedArms: [], constantFlips: [], uncoveredArms: [], auditBlock: '' };
  }

  const testBlocks = splitIntoTestBlocks(String(addedTestText ?? ''), 'test');
  const effectiveTestCount = Math.max(testBlocks.length, String(addedTestText ?? '').trim() ? 1 : 0);
  const uncoveredArms = modifiedArms.filter((arm) => !testCoversArm(arm, addedTestText));

  // Trigger when:
  //   (1) >= 2 distinct arms changed AND at least one modified arm is NOT covered by the added test(s), OR
  //   (2) ANY arm flipped from a dynamic expression to a constant rejection literal (`false`/`None`/`null`/`Err`)
  //       AND that flipped arm has no positive/preserving control in the added test(s)!
  const multiArmGap = modifiedArms.length >= 2 && (uncoveredArms.length > 0 || effectiveTestCount < modifiedArms.length);
  const uncoveredConstFlip = constantFlips.some((cf) => !testCoversArm(cf, addedTestText));

  if (!multiArmGap && !uncoveredConstFlip) {
    return {
      triggered: false,
      reason: 'modified_arms_covered_by_tests',
      modifiedArms,
      constantFlips,
      uncoveredArms: [],
      auditBlock: '',
    };
  }

  const lines = [
    `[late-edit-branch-scope-gap] Late edit to \`${filePath}\` modified ${modifiedArms.length} conditional arm(s), including unverified sibling/constant-rejection change(s):`,
    ...modifiedArms.map(
      (a) =>
        `- Branch \`${a.kind} (${a.guard})\`: \`${a.beforeBody}\` -> \`${a.afterBody}\`${a.flippedToConstReject ? ' [CONSTANT REJECTION FLIP]' : ''}${uncoveredArms.includes(a) ? ' [NOT EXERCISED BY NEW TEST]' : ''}`,
    ),
    'Independently verify against `<spec>` whether every modified branch (especially any sibling arm flipped to constant `false`/`null`/`None` without a preserving positive control) was actually authorized by the specification.',
  ];

  return {
    triggered: true,
    reason: uncoveredConstFlip ? 'constant_rejection_flip_uncovered' : 'multi_arm_scope_expansion_uncovered',
    modifiedArms,
    constantFlips,
    uncoveredArms,
    auditBlock: lines.join('\n'),
  };
}

// ============================================================================
// PART B: Observer-Target Switch Audit (`[test-observer-switched]`)
// ============================================================================

const EQUIVALENT_ASSERTION_REWRITES = [
  // Jackson T522 Java compatibility rewrite: `List.of(...)` <-> `Collections.singletonList(...)` <-> `Arrays.asList(...)`
  [/\bCollections\.singletonList\s*\(/g, 'List.of('],
  [/\bArrays\.asList\s*\(/g, 'List.of('],
  [/\bCollections\.emptyList\s*\(\s*\)/g, 'List.of()'],
  // Macro/helper equivalences keeping the same observed target
  [/\bassertEquals\s*\(/g, 'assert_eq('],
  [/\bassert_eq!\s*\(/g, 'assert_eq('],
  [/\bassert\.strictEqual\s*\(/g, 'assert.equal('],
  [/\bassert\.deepStrictEqual\s*\(/g, 'assert.deepEqual('],
];

const ARTIFACT_PATH_RE = /["'`]([A-Za-z0-9_./-]+\.(?:cmake|json|ya?ml|toml|xml|conf|ini|sql|txt|pc|lock|cfg|ini|env|html|css|mjs|js|ts|py|go|rs|java))["'`]/gi;
const OWNER_ROLE_PATTERNS = [
  { role: 'consumer_app', re: /\b(?:consumer|app\/|app_|client\/|client_|caller|downstream|subproject|subproj|child_proj)\b/i },
  { role: 'dependency_pkg', re: /\b(?:dep\/|dep_|dependency|upstream|provider|root_proj|root_build|backend|origin_srv)\b/i },
];

function normalizeEquivalentAssertionSyntax(body) {
  let s = String(body ?? '');
  for (const [re, rep] of EQUIVALENT_ASSERTION_REWRITES) {
    s = s.replace(re, rep);
  }
  return s;
}

function extractObserverSignature(body) {
  const norm = normalizeEquivalentAssertionSyntax(body);
  const paths = new Set();
  for (const m of norm.matchAll(ARTIFACT_PATH_RE)) {
    paths.add(m[1].replace(/^\.\//, ''));
  }

  // Extract file-read targets (`open(x)`, `read_text`, `readFileSync(x)`, `Path(x)`)
  const readTargets = new Set();
  for (const m of norm.matchAll(/\b(?:open|readFileSync|readFile|ReadFile|read_to_string|Path)\s*\(\s*([^)\n]{2,80})\)/g)) {
    const arg = m[1].trim();
    const quoted = arg.match(/["'`]([^"'`]+)["'`]/);
    readTargets.add(quoted ? quoted[1] : arg.replace(/\s+/g, ''));
  }

  // Owner roles present in observed paths / load variables / assertion subjects
  const roles = new Set();
  for (const p of OWNER_ROLE_PATTERNS) {
    if (p.re.test(norm)) roles.add(p.role);
  }

  // Extract assertion call subjects (`assert ... in <var>`, `assert.equal(<var>...`)
  const assertLines = norm
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /\b(?:assert|expect|require\.)/i.test(l));

  return { paths, readTargets, roles, assertLines, normalized: norm };
}

/**
 * Detect when a `FAIL -> PASS` repair switches the **observed file or caller/owner target**
 * (e.g. DS Conan `T207 -> T208`: consumer `app/liba-Target-release.cmake` -> dependency `dep/liba-Target-release.cmake`),
 * while staying 100% silent on equivalent assertion rewrites (`Jackson T522` `List.of` -> `Collections.singletonList`,
 * variable renames on the same observed file/subject, and added assertions).
 */
export function detectTestObserverSwitch({
  beforeTestText = '',
  afterTestText = '',
  filePath = 'test/probe.py',
} = {}) {
  const beforeBlocks = splitIntoTestBlocks(String(beforeTestText), filePath);
  const afterBlocks = splitIntoTestBlocks(String(afterTestText), filePath);
  const bList = beforeBlocks.length > 0 ? beforeBlocks : [{ name: 'probe', body: String(beforeTestText) }];
  const aList = afterBlocks.length > 0 ? afterBlocks : [{ name: 'probe', body: String(afterTestText) }];
  const afterByName = new Map(aList.map((b) => [b.name, b]));

  const switches = [];
  for (let i = 0; i < bList.length; i += 1) {
    const b = bList[i];
    const a = afterByName.get(b.name) || aList[i];
    if (!a) continue;

    const sigB = extractObserverSignature(b.body);
    const sigA = extractObserverSignature(a.body);

    // If normalized bodies are identical (e.g. Jackson T522 `List.of` -> `Collections.singletonList`), 0 switch!
    if (sigB.normalized.replace(/\s+/g, ' ') === sigA.normalized.replace(/\s+/g, ' ')) continue;

    const removedPaths = [...sigB.paths].filter((p) => !sigA.paths.has(p));
    const addedPaths = [...sigA.paths].filter((p) => !sigB.paths.has(p));
    const removedRoles = [...sigB.roles].filter((r) => !sigA.roles.has(r));
    const addedRoles = [...sigA.roles].filter((r) => !sigB.roles.has(r));

    const pathSwitched = removedPaths.length > 0 && addedPaths.length > 0;
    const ownerRoleSwitched = removedRoles.length > 0 && addedRoles.length > 0;

    if (!pathSwitched && !ownerRoleSwitched) continue;

    const reasons = [];
    if (pathSwitched) {
      reasons.push(`observed artifact path switched (${removedPaths.join(', ')} -> ${addedPaths.join(', ')})`);
    }
    if (ownerRoleSwitched) {
      reasons.push(`observed owner/caller role switched (${removedRoles.join(', ')} -> ${addedRoles.join(', ')})`);
    }

    switches.push({
      file: filePath,
      testName: b.name || `block#${i + 1}`,
      reasons,
    });
  }

  if (switches.length === 0) {
    return { triggered: false, reason: 'observer_preserved', switches: [], auditBlock: '' };
  }

  const lines = [
    '[test-observer-switched] Repair test/probe switched its observed file or caller/owner target from the failing check to a different target:',
    ...switches.map(
      (s) => `- \`${s.file}\` (\`${s.testName}\`): ${s.reasons.join('; ')}. Verify that the ORIGINAL caller/consumer output still satisfies \`<spec>\` rather than checking only the alternate target.`,
    ),
  ];

  return {
    triggered: true,
    reason: 'observer_target_switched',
    switches,
    auditBlock: lines.join('\n'),
  };
}
