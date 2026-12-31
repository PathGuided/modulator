// Study 21: Non-First Candidate Position & Mixed-Input Choice Falsification + Equivalent Output-Tree Diff
// Standalone, QuickJS-safe, zero LLM calls, zero benchmark/task identifiers or paths.
// Operates strictly as a pre-F0 1-bullet discriminating counterexample + $0 reviewer audit block
// (0 mandatory builder finish-refusal holds).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

export const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$/i;

/**
 * Parse a unified git diff into per-file `{ path, isTest, added, removed, hunks, raw }` entries.
 */
export function parseUnifiedPatch(patchText) {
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
        hunks: [{ oldCount: 0, newStart: 1, newCount: raw.split(/\r?\n/).length, header: '', added: raw, contextAndAdded: raw }],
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
    let cur = null;

    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      const hm = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/.exec(line);
      if (hm) {
        if (cur) hunks.push(cur);
        cur = {
          oldCount: hm[2] === undefined ? 1 : Number(hm[2]),
          newStart: Number(hm[3]),
          newCount: hm[4] === undefined ? 1 : Number(hm[4]),
          header: hm[5].trim(),
          addedArr: [],
          ctxAddArr: [],
        };
        continue;
      }
      if (!cur) continue;
      if (line.startsWith('+')) {
        const txt = line.slice(1);
        addedLines.push(txt);
        cur.addedArr.push(txt);
        cur.ctxAddArr.push(txt);
      } else if (line.startsWith('-')) {
        removedLines.push(line.slice(1));
      } else if (line.startsWith(' ')) {
        cur.ctxAddArr.push(line.slice(1));
      }
    }
    if (cur) hunks.push(cur);

    files.push({
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      hunks: hunks.map((h) => ({
        oldCount: h.oldCount,
        newStart: h.newStart,
        newCount: h.newCount,
        header: h.header,
        added: h.addedArr.join('\n'),
        contextAndAdded: h.ctxAddArr.join('\n'),
      })),
      raw: chunk,
    });
  }
  return files;
}

/**
 * Strip line & block comments (optionally keeping string literals when inspecting fixture definitions).
 */
export function stripComments(code, { stripStrings = true } = {}) {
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
      let lit = src.slice(i, i + 3);
      i += 3;
      while (i < n && !(src[i] === q && src[i + 1] === q && src[i + 2] === q)) {
        lit += src[i];
        i += 1;
      }
      lit += src.slice(i, i + 3);
      i += 3;
      out += stripStrings ? lit.replace(/[^\n]/g, ' ') : lit;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      let lit = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n) {
        lit += src[i];
        i += 1;
      }
      out += stripStrings ? ' "" ' : lit;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

// ============================================================================
// Per-Function Splitting (prevents cross-function false positives)
// ============================================================================

const PY_DEF_RE = /^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
const BRACE_FN_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:public|private|protected|internal|static|final|override|async|pub(?:\([^)]*\))?|\s)*(?:func\s*(?:\([^)]*\)\s*)?[A-Za-z_][A-Za-z0-9_]*|function\s*\*?\s*[A-Za-z_][A-Za-z0-9_]*|fn\s+[A-Za-z_][A-Za-z0-9_]*|(?:async\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{)/;

function splitFunctions(source, isPy) {
  const lines = String(source || '').split(/\r?\n/);
  const funcs = [];
  if (isPy) {
    for (let i = 0; i < lines.length; i++) {
      const m = PY_DEF_RE.exec(lines[i]);
      if (!m) continue;
      const baseIndent = m[1].length;
      let j = i + 1;
      while (j < lines.length) {
        const ln = lines[j];
        if (ln.trim() && !ln.trim().startsWith('#')) {
          const ind = (ln.match(/^(\s*)/) || ['', ''])[1].length;
          if (ind <= baseIndent) break;
        }
        j += 1;
      }
      funcs.push({ name: m[2], body: lines.slice(i, j).join('\n') });
    }
    return funcs;
  }

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!BRACE_FN_RE.test(ln)) continue;
    if (/^\s*(?:if|else\s+if|for|while|switch|catch|match|loop|synchronized)\b/.test(ln)) continue;
    let opened = false;
    let depth = 0;
    let end = i;
    for (let j = i; j < lines.length; j++) {
      const clean = stripComments(lines[j], { stripStrings: true });
      for (const ch of clean) {
        if (ch === '{') {
          depth += 1;
          opened = true;
        } else if (ch === '}') {
          depth -= 1;
        }
      }
      if (!opened && j - i > 6) break;
      if (opened && depth <= 0) {
        end = j;
        break;
      }
    }
    if (opened && end >= i) {
      funcs.push({ name: ln.trim().slice(0, 60), body: lines.slice(i, end + 1).join('\n') });
    }
  }
  return funcs;
}

function getFileFunctionUnits(pf, { cwd = null } = {}) {
  const isPy = /\.py$/i.test(pf.path);
  // Prefer full function bodies from cwd if modified lines fall inside them; otherwise split added/hunks
  const units = [];
  if (cwd) {
    const abs = join(cwd, pf.path);
    if (existsSync(abs)) {
      try {
        const full = readFileSync(abs, 'utf8');
        const allFns = splitFunctions(full, isPy);
        if (allFns.length > 0) {
          // Keep functions that intersect added code tokens/lines
          const addedSet = new Set(
            pf.added
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l.length >= 12),
          );
          for (const fn of allFns) {
            const fnLines = fn.body.split(/\r?\n/).map((l) => l.trim());
            if (fnLines.some((l) => addedSet.has(l))) units.push(fn);
          }
          if (units.length > 0) return units;
        }
      } catch {
        // fall through to patch hunks
      }
    }
  }

  for (const h of pf.hunks || []) {
    const combined = `${h.header ? `${h.header}\n` : ''}${h.contextAndAdded}`;
    const fns = splitFunctions(combined, isPy);
    if (fns.length > 0) {
      units.push(...fns);
    } else {
      units.push({ name: h.header || pf.path, body: combined });
    }
  }
  return units.length > 0 ? units : [{ name: pf.path, body: pf.added }];
}

// ============================================================================
// Mechanism A: First-Candidate Default Bias & Compressed Mixed-Override Choice
// ============================================================================

const CANDIDATE_COLLECTION_RE =
  /\b(?:candidates|alternatives|providers|matches|versions|remaining|options|satisfiable)\b/i;

const POSITIONAL_FIRST_FALLBACK_RE =
  /\b(?:(?:candidates|alternatives|providers|matches|versions|remaining|options|satisfiable)\s*\[\s*0\s*\]|chosen(?:_idx|_index|Idx)?\s*=\s*(?:0\b|remaining\s*\[\s*0\s*\]|candidates\s*\[\s*0\s*\]|alternatives\s*\[\s*0\s*\]|providers\s*\[\s*0\s*\]|matches\s*\[\s*0\s*\])|next\s*\(\s*iter\s*\(|(?:candidates|alternatives|providers|matches|remaining)\.(?:get\s*\(\s*0\s*\)|first\s*\(\s*\)))/;

const OVERRIDE_OR_FORCE_BRANCH_RE =
  /(?:\.\s*(?:override|force|is_override|isOverride|override_only|overrideOnly|prefer|priority)\b|\b(?:override_only|is_override|has_override|override_match|force_override)\b|\[["'](?:override|force)["']\])/i;

const CONSUMER_OR_REQ_LOOKUP_RE =
  /\b(?:require|requires|prev_require|prev_node|downstream|consumer|dep|deps|dependency|dependencies|requester|caller|edge|edges|graph|node)\b/i;

const ASSERTION_RE = /\b(?:assert|require|expect|t\.(?:Errorf?|Fatalf?|Fail(?:Now)?)|self\.assert\w*|!=|==|===|!==)\b/;

function evaluateMechanismATests(testFiles) {
  let hasOverrideOnlyControl = false;
  let hasMixedIntermediateNonFirst = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];

    for (const blk of list) {
      const cleanName = String(blk.name || '');
      const noComments = stripComments(blk.body, { stripStrings: false });
      const cleanCode = stripComments(blk.body, { stripStrings: true });
      const combined = `${cleanName}\n${noComments}`
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ');

      if (!ASSERTION_RE.test(cleanCode)) continue;

      const mentionsOverride =
        /\boverride\s*[:=]\s*(?:True|true)|\boverride[_ ]?only\b|\bwith_override\b|\boverrides?\b/i.test(combined);
      const mentionsChoiceOrAlt =
        /\b(?:alternative|alternatives|candidate|candidates|choose|choice|provider|providers|primary|fallback|second)\b/i.test(
          combined,
        );
      if (!mentionsOverride || !mentionsChoiceOrAlt) continue;

      // 1) Override-only negative control (override alone does not attract the alternative)
      if (
        /\b(?:override\s*alone|override\s*only|does\s*not\s*(?:choose|attract|select)|not\s*chosen|not\s*selected)\b/i.test(
          combined,
        )
      ) {
        hasOverrideOnlyControl = true;
      }

      // 2) Mixed provenance + non-first winner:
      // Must have BOTH an override AND an intermediate/second real consumer requirement in the SAME test
      // AND explicitly exercise a non-first candidate winning (second / index 1 / non-first / intermediate + outer override).
      const hasIntermediateRealConsumer =
        /\b(?:intermediate|middle|mid|libb|dep_b|service_b|consumer_b|real\s*req|real\s*dep|ordinary\s*req|mixed)\b/i.test(
          combined,
        ) &&
        /\b(?:outer|root|app|top|consumer)\b/i.test(combined);

      const hasNonFirstWinnerSignal =
        /\b(?:non[-_ ]?first|second|index\s*1|cand(?:idate)?\s*2|alt(?:ernative)?\s*2|fallback_first|desired_second)\b/i.test(
          combined,
        );

      // Also detect inline candidate list order `[first, second]` where the asserted winner is NOT `first`!
      // Example: `candidates = ["a", "b"]` or `alternatives=["b/2.0"]` with `"a/1.0"` first and asserting `"b/..."` wins.
      let assertedSecondOverFirst = false;
      const altListMatch =
        /requires\(\s*["']([a-zA-Z0-9_-]+)\/[^"']+["'][^)]*alternatives\s*=\s*\[\s*["']([a-zA-Z0-9_-]+)\/[^"']+["']/.exec(
          noComments,
        ) ||
        /(?:candidates|alternatives|providers)\s*[:=]\s*\[\s*["']([a-zA-Z0-9_-]+)(?:\/[^"']+|@[^"']+)?["']\s*,\s*["']([a-zA-Z0-9_-]+)(?:\/[^"']+|@[^"']+)?["']/.exec(
          noComments,
        );
      if (altListMatch) {
        const firstName = altListMatch[1];
        const secondName = altListMatch[2];
        if (firstName !== secondName) {
          // Check assertion lines expect secondName (not firstName) with an overridden version
          const assertLines = noComments
            .split(/\r?\n/)
            .filter((l) => ASSERTION_RE.test(l))
            .join('\n');
          if (assertLines.includes(secondName) && !new RegExp(`["']${firstName}[/@][^"']*["']\\s+in\\b`).test(assertLines)) {
            assertedSecondOverFirst = true;
          }
        }
      }

      if (hasIntermediateRealConsumer && (hasNonFirstWinnerSignal || assertedSecondOverFirst)) {
        hasMixedIntermediateNonFirst = true;
      }
    }
  }

  return {
    hasOverrideOnlyControl,
    hasMixedIntermediateNonFirst,
    satisfied: hasOverrideOnlyControl && hasMixedIntermediateNonFirst,
  };
}

function checkMechanismA(prodFiles, testFiles, { cwd = null } = {}) {
  const matchedFiles = [];

  for (const pf of prodFiles) {
    const units = getFileFunctionUnits(pf, { cwd });
    for (const u of units) {
      const clean = stripComments(u.body, { stripStrings: true });
      if (
        CANDIDATE_COLLECTION_RE.test(clean) &&
        POSITIONAL_FIRST_FALLBACK_RE.test(clean) &&
        OVERRIDE_OR_FORCE_BRANCH_RE.test(clean) &&
        CONSUMER_OR_REQ_LOOKUP_RE.test(clean)
      ) {
        matchedFiles.push(pf.path);
        break;
      }
    }
  }

  if (matchedFiles.length === 0) return null;
  const cov = evaluateMechanismATests(testFiles);
  if (cov.satisfied) return null;

  const missing = [];
  if (!cov.hasMixedIntermediateNonFirst) {
    missing.push(
      'a mixed-provenance non-first winner case (list the desired candidate SECOND `[fallback_first, desired_second]` with an intermediate consumer requiring `desired_second` AND an outer consumer overriding `desired_second` to a newer version -> must select `desired_second` at the overridden version, not fall back to index 0)',
    );
  }
  if (!cov.hasOverrideOnlyControl) {
    missing.push('a paired override-only control where NO intermediate real requirement exists -> must keep `fallback_first`');
  }

  return {
    trigger: 'first_candidate_bias_and_mixed_override_choice',
    files: matchedFiles,
    testCoverage: cov,
    bullet:
      `[choice-falsification:first_candidate_bias_and_mixed_override_choice] ${matchedFiles.slice(0, 2).join(', ')} selects among ordered candidates with a positional first-item fallback (\`[0]\`) while branching on \`override\`/\`force\` alongside consumer requirement lookups. Placing the winning candidate first lets a broken fallback-to-0 chooser pass. Add ${missing.join(' plus ')} and verify the chooser separates ordinary requirement presence from version-override provenance.`,
  };
}

// ============================================================================
// Mechanism B: Negative-Leak-Only Check vs Full Equivalent Output-Tree Diff
// ============================================================================

const LOCAL_ALIAS_SEMANTIC_RE =
  /\b(?:known_as|knownAs|local_name|localName|local_names|localNames|local_alias|localAlias|alias_map|aliasMap|real_name|realName|aliased_deps|aliasedDeps|name_alias|nameAlias)\b/;

const DEPENDENCY_MODEL_PATH_OR_CODE_RE =
  /(?:dep|deps|dependenc|require|model|package|cpp_info|manifest|descriptor|component|export|generator|emitter|render|artifact)/i;

const GENERATOR_OR_OUTSIDE_TEST_RE =
  /\b(?:generate|generator|generators|emit|emitter|render|export|exporter|output|cmake|pkgconfig|artifact|artifacts|manifest|outside|external|consumer|files)\b/i;

const POSITIVE_OUTPUT_TREE_DIFF_RE =
  /(?:(?:output_tree|outputTree|file_set|fileSet|generated_files|generatedFiles|expected_files|expectedFiles|canonical_files|canonicalFiles|baseline_files|baselineFiles|real_files|realFiles|aliased_files|aliasedFiles|tree_a|tree_b)[\s\S]{0,160}(?:==|===|assertEqual|deepStrictEqual|deepEqual|toEqual)|(?:sorted\s*\(\s*os\.listdir|set\s*\(\s*os\.listdir|readdirSync|glob\s*\()[\s\S]{0,200}(?:==|===|assertEqual|deepStrictEqual|deepEqual)|(?:canonical|unaliased|baseline|real_name|control)[\s\S]{0,260}(?:==|===|assertEqual|deepStrictEqual|deepEqual)[\s\S]{0,160}(?:aliased|local|known_as|alias))/i;

const NEGATIVE_LEAK_ONLY_RE =
  /(?:\bnot\s+in\b|!\s*[A-Za-z0-9_.]+\.includes\s*\(|assertNotIn|KeyError|local[-_ ]?missing|not\s+found|unexpected\s+not\s+in)/i;

// The two generator calls can be many lines apart. Match the comparison itself.
const COMPARE_OUTPUTS_RE =
  /\b(?:actual(?:_tree)?\s*==\s*expected(?:_tree)?|(?:assertEqual|deepStrictEqual|deepEqual)\s*\(\s*actual(?:_tree)?\s*,\s*expected(?:_tree)?\s*\))/;

function evaluateMechanismBTests(testFiles) {
  let hasEquivalentOutputTreeDiff = false;
  let hasNegativeLeakOnlyCheck = false;
  let sawAnyGeneratorOrOutsideTest = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];

    for (const blk of list) {
      const cleanName = String(blk.name || '');
      const noComments = stripComments(blk.body, { stripStrings: false });
      const cleanCode = stripComments(blk.body, { stripStrings: true });
      const combined = `${cleanName}\n${noComments}`
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ');

      if (!GENERATOR_OR_OUTSIDE_TEST_RE.test(combined)) continue;
      sawAnyGeneratorOrOutsideTest = true;

      if (!ASSERTION_RE.test(cleanCode)) continue;

      const comparedOutputs = /\b(?:canonical|unaliased|baseline)\b/i.test(combined) &&
        /\b(?:alias|aliased|local)\b/i.test(combined) && COMPARE_OUTPUTS_RE.test(cleanCode);
      if (comparedOutputs || POSITIVE_OUTPUT_TREE_DIFF_RE.test(noComments)) {
        hasEquivalentOutputTreeDiff = true;
      } else if (NEGATIVE_LEAK_ONLY_RE.test(noComments)) {
        hasNegativeLeakOnlyCheck = true;
      }
    }
  }

  return {
    sawAnyGeneratorOrOutsideTest,
    hasEquivalentOutputTreeDiff,
    hasNegativeLeakOnlyCheck,
    satisfied: hasEquivalentOutputTreeDiff,
  };
}

function checkMechanismB(prodFiles, testFiles) {
  // Multi-file alias/rename/local-name mapping diff touching dependency/model/package interfaces
  const aliasModelFiles = [];
  for (const pf of prodFiles) {
    const clean = stripComments(pf.added, { stripStrings: true });
    if (LOCAL_ALIAS_SEMANTIC_RE.test(clean) && DEPENDENCY_MODEL_PATH_OR_CODE_RE.test(`${pf.path}\n${clean}`)) {
      aliasModelFiles.push(pf.path);
    }
  }

  // Require >= 2 production files carrying alias/local-name dependency semantics to avoid single-file noise
  if (aliasModelFiles.length < 2) return null;

  const cov = evaluateMechanismBTests(testFiles);
  if (cov.satisfied) return null;

  const detail = cov.hasNegativeLeakOnlyCheck
    ? 'existing output/consumer tests only check negative alias-string absence (`not in` / `!includes`), which passes even when generated files are missing or routed to the wrong real package'
    : 'tests do not compare the complete generated output tree / artifact file set of a locally aliased setup against an equivalent canonical unaliased control';

  return {
    trigger: 'negative_leak_only_vs_equivalent_output_tree',
    files: aliasModelFiles,
    testCoverage: cov,
    bullet:
      `[output-tree-falsification:negative_leak_only_vs_equivalent_output_tree] Multi-file dependency alias/local-name mapping across ${aliasModelFiles.slice(0, 3).join(', ')} touches model/dependency interfaces, but ${detail}. Add a positive equivalent-output-tree test comparing the full generated file set and key map of the aliased configuration against an identical unaliased canonical control.`,
  };
}

/**
 * Main $0 detector for Study 21.
 * Accepts `{ patchText, cwd, prodFiles, testFiles }`.
 */
export function detectChoiceAndOutputFalsification({
  patchText = '',
  cwd = null,
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  const findings = [];
  const mechA = checkMechanismA(prod, tests, { cwd });
  if (mechA) findings.push(mechA);
  const mechB = checkMechanismB(prod, tests);
  if (mechB) findings.push(mechB);

  // Deliver at most 1 concise bullet pre-F0 (highest-priority finding first) + full block for reviewer
  const primaryBullet = findings.length > 0 ? findings[0].bullet : '';
  const auditBlock = findings.map((f) => f.bullet).join('\n');

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    primaryBullet,
    auditBlock,
  };
}
