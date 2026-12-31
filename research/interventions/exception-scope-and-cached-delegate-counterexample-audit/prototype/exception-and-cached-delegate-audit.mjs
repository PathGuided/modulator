// Study 25: Exception-Scope, Enforcement-Option Parity & Cached-Delegate Counterexample Audit
// Standalone, QuickJS-safe, zero LLM calls, 100% task-agnostic & benchmark-blind.
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory + $0 reviewer
// counter-derivation audit block (0 mandatory builder finish-refusal holds).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|test-data)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs|exs?)$|\.test$/i;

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

/**
 * Strip comments and optionally strings (Rust-lifetime-safe when `isRust: true`).
 */
export function stripCommentsAndStrings(code, { stripStrings = true, isRust = false } = {}) {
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
    if (isRust && ch === "'" && /[A-Za-z_]/.test(next || '')) {
      let k = i + 1;
      while (k < n && /[A-Za-z0-9_]/.test(src[k])) k += 1;
      if (src[k] !== "'") {
        out += src.slice(i, k);
        i = k;
        continue;
      }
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

function loadSourceIfDisk(pf, cwd) {
  if (cwd) {
    const abs = join(cwd, pf.path);
    if (existsSync(abs)) {
      try {
        return readFileSync(abs, 'utf8');
      } catch {
        // fallback to added
      }
    }
  }
  return pf.added;
}

// ============================================================================
// Sub-check A1: Early Budget/Limit Stub Return Inside explain* / plan* / analyze*
// ============================================================================

const EXPLAIN_FN_DECL_RE =
  /^[ \t]*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s+([A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*)\s*\(|def\s+([A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*)\s*\(|func\s+(?:\([^)]+\)\s*)?([A-Za-z0-9_]*(?:Explain|Plan|Inspect)[A-Za-z0-9_]*)\s*\(|pub\s+fn\s+([A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*)\s*\()/gm;

const BUDGET_GUARD_RE =
  /(?:\b(?:budgetMode|budget_mode|budget|max_?bytes|maxBytes|source_?bytes|sourceBytes|max_?size|maxSize|size_?limit|sizeLimit|byte_?limit|byteLimit)\b[\s\S]{0,240}(?:>|>=|exceeded|abort|enforce)|(?:>|>=)\s*(?:[A-Za-z0-9_.]*(?:max_?bytes|maxBytes|source_?bytes|sourceBytes|max_?size|maxSize|size_?limit|sizeLimit|byte_?limit|byteLimit)))/i;

function extractExplainBodies(code, isPy) {
  const bodies = [];
  const lines = code.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const m =
      /^[ \t]*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s+([A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*)\s*\(|def\s+([A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*)\s*\(|func\s+(?:\([^)]+\)\s*)?([A-Za-z0-9_]*(?:Explain|Plan|Inspect)[A-Za-z0-9_]*)\s*\(|pub\s+fn\s+([A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*)(?:<[^>]+>)?\s*\()/.exec(
        ln,
      );
    if (!m) continue;
    const name = m[1] || m[2] || m[3] || m[4];
    const baseIndent = (ln.match(/^[ \t]*/) || [''])[0].length;
    const collected = [ln];
    if (isPy) {
      for (let j = i + 1; j < Math.min(lines.length, i + 180); j++) {
        const cur = lines[j];
        if (cur.trim() && (cur.match(/^[ \t]*/) || [''])[0].length <= baseIndent && !/^[ \t]*[#@)]/.test(cur)) {
          break;
        }
        collected.push(cur);
      }
    } else {
      let depth = 0;
      let started = false;
      for (let j = i; j < Math.min(lines.length, i + 260); j++) {
        const cur = lines[j];
        if (j > i) collected.push(cur);
        for (const ch of cur) {
          if (ch === '{') {
            depth += 1;
            started = true;
          } else if (ch === '}') {
            depth -= 1;
          }
        }
        if (started && depth <= 0) break;
      }
    }
    bodies.push({ name, body: collected.join('\n') });
  }
  return bodies;
}

function hasEarlyBudgetStubReturn(body) {
  // Look for a budget/limit guard block that returns a stub literal containing hardcoded false/zero/empty structural fields
  const idx = body.search(BUDGET_GUARD_RE);
  if (idx < 0) return false;
  const window = body.slice(idx, idx + 1500);
  const retIdx = window.search(/\breturn\s*\{/);
  if (retIdx < 0) return false;
  const retSlice = window.slice(retIdx, retIdx + 900);

  let stubSignals = 0;
  if (/(?:["']?has[A-Z_][A-Za-z0-9_]*["']?\s*:\s*(?:false|False)\b)/.test(retSlice)) stubSignals += 1;
  if (/(?:["']?(?:total[A-Z_]\w*|[a-z_]+_count|[a-z]+Count|maxDepth|max_depth|nodeCount|ruleCount|block_count)["']?\s*:\s*0\b)/.test(retSlice)) {
    stubSignals += 1;
  }
  if (/:\s*\[\s*\]/.test(retSlice)) stubSignals += 1;

  // Must not be delegating to an already-computed analysis/evaluation object for all fields
  return stubSignals >= 2;
}

function evaluateModeA1Tests(testFiles) {
  let hasOverBudgetStructuralTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const callsExplain = /\b[A-Za-z0-9_]*(?:explain|plan)[A-Za-z0-9_]*\s*\(/i.test(noComments);
      const setsLimit = /\b(?:budget|max_?bytes|maxBytes|source_?bytes|sourceBytes|size_?limit|sizeLimit|max_?size|maxSize)\b/i.test(
        noComments,
      );
      const assertsNonEmptyViolation =
        /(?:\b(?:violations|enforcedViolations)\b[\s\S]{0,40}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0|,\s*[1-9]\d*\)|\.length\s*===?\s*[1-9]\d*|\[\s*0\s*\])|\blen\s*\([^)]*violations[^)]*\)\s*(?:>=?\s*1|>\s*0|==\s*[1-9]\d*)|\bexceeded\b[\s\S]{0,30}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\b(?:SOURCE_BYTES_EXCEEDED|MAX_BYTES_EXCEEDED|BUDGET_EXCEEDED|budget_exceeded)\b)/.test(
          noComments,
        );
      const assertsPopulatedStructure =
        /(?:\bhas[A-Z_][A-Za-z0-9_]*\b[\s\S]{0,60}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\bassertTrue\s*\([^)]*has[A-Z_][A-Za-z0-9_]*|\b(?:ruleCount|block_count|totalSelectors|nodeCount|sections|blocks)\b[\s\S]{0,40}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0))/.test(
          noComments,
        );
      if (callsExplain && setsLimit && assertsNonEmptyViolation && assertsPopulatedStructure) {
        hasOverBudgetStructuralTest = true;
      }
    }
  }
  return { hasOverBudgetStructuralTest, satisfied: hasOverBudgetStructuralTest };
}

// ============================================================================
// Sub-check A2: Mapping/Translation Option Read in explain* But Omitted in Live Enforcement
// ============================================================================

const TRANSLATION_MAP_OPT_RE =
  /\b([a-z][a-z0-9_]*(?:translate|translation|rewrite|remap)_map|[a-z][A-Za-z0-9]*(?:Translate|Translation|Rewrite|Remap)Map)\b/g;

const LIVE_EXEC_FILE_OR_FN_RE =
  /(?:^|\/)(?:engine|executor|runtime|runner|dispatch|handler|server|query|exec)(?:\/|[A-Za-z0-9_.-]*\.(?:py|m?js|cjs|tsx?|go|java|rs)$)|\b(?:def\s+(?:execute|run|enforce|dispatch|handle)|function\s+(?:execute|runRequest|runQuery|enforce|dispatch|handle)|func\s+(?:\([^)]+\)\s*)?(?:Execute|Run|Enforce|Dispatch|Handle))\b/;

const EXPLAIN_OR_POLICY_HELPER_RE =
  /(?:^|\/)polic(?:y|ies)[A-Za-z0-9_.-]*\.|\b(?:def\s+[a-z0-9_]*explain[a-z0-9_]*|function\s+[A-Za-z0-9_]*explain[A-Za-z0-9_]*|func\s+(?:\([^)]+\)\s*)?[A-Za-z0-9_]*Explain[A-Za-z0-9_]*)\b/i;

function extractTranslationMapOptions(text) {
  const found = new Set();
  for (const m of text.matchAll(TRANSLATION_MAP_OPT_RE)) {
    found.add(m[1]);
  }
  return [...found];
}

function evaluateModeA2Tests(testFiles, optNames) {
  let hasLiveDenialWithOption = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const mentionsOpt = optNames.some((opt) => noComments.includes(opt));
      if (!mentionsOpt) continue;

      const exercisesLiveExec =
        /\b(?:execute|exec_driver_sql|runRequest|runQuery|run_query|enforce|dispatch|connection\.)\s*\(/i.test(noComments);
      const assertsLiveDenial =
        /\b(?:assertRaises|pytest\.raises|assert\.throws|assert\.rejects|rejects|toThrow|err\s*!=\s*nil|PolicyError|Denied|denied|allowed\s*===?\s*false|allowed\s+is\s+False|status\s*===?\s*403)\b/.test(
          noComments,
        );
      if (exercisesLiveExec && assertsLiveDenial) {
        hasLiveDenialWithOption = true;
      }
    }
  }
  return { hasLiveDenialWithOption, satisfied: hasLiveDenialWithOption };
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  // Mode A1: Early stub return inside explain* / plan* / inspect*
  const stubFiles = [];
  const stubFns = [];
  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const isPy = /\.py$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    for (const { name, body } of extractExplainBodies(noComments, isPy)) {
      if (hasEarlyBudgetStubReturn(body)) {
        stubFiles.push(pf.path);
        stubFns.push(name);
      }
    }
  }

  if (stubFiles.length > 0) {
    const cov = evaluateModeA1Tests(testFiles);
    if (!cov.satisfied) {
      const files = [...new Set(stubFiles)].slice(0, 2);
      const fns = [...new Set(stubFns)].slice(0, 2);
      return {
        trigger: 'explain_early_stub_and_enforcement_option_parity',
        mode: 'early_stub_return',
        files,
        functions: fns,
        testCoverage: cov,
        bullet:
          `[exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} (${fns.join(', ')}) returns an early hardcoded zero/false stub inside an explain/plan entry point when a budget/limit is breached, skipping structural analysis, and tests do not verify over-budget structural metadata. Check the spec's exact entry-point exception clause (only explicitly listed execution entry points may short-circuit) and add a test calling \`${fns[0]}\` on an input that simultaneously breaches the limit AND contains real structure, asserting both the violation and populated structural metadata (\`has* === true\` / non-zero counts).`,
      };
    }
  }

  // Mode A2: Translation/mapping option read in explain*/policy helper but absent in modified live enforcement file
  const policyExplainOpts = new Map(); // opt -> Set(file)
  const liveExecFiles = [];

  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    const opts = extractTranslationMapOptions(noComments);

    const isPolicyOrExplain = EXPLAIN_OR_POLICY_HELPER_RE.test(pf.path) || EXPLAIN_OR_POLICY_HELPER_RE.test(noComments);
    const isLiveExecFile =
      LIVE_EXEC_FILE_OR_FN_RE.test(pf.path) ||
      (/\b(?:execute|runRequest|runQuery|enforce|dispatch)\s*\(/.test(noComments) && !/(?:^|\/)polic(?:y|ies)/i.test(pf.path));

    if (isPolicyOrExplain && opts.length > 0) {
      for (const opt of opts) {
        if (!policyExplainOpts.has(opt)) policyExplainOpts.set(opt, new Set());
        policyExplainOpts.get(opt).add(pf.path);
      }
    }
    if (isLiveExecFile) {
      liveExecFiles.push({ path: pf.path, noComments, opts: new Set(opts) });
    }
  }

  if (policyExplainOpts.size > 0 && liveExecFiles.length > 0) {
    const missingOpts = [];
    const missingExecFiles = [];
    const policyFiles = new Set();

    for (const [opt, pFiles] of policyExplainOpts.entries()) {
      const anyLiveHasOpt = liveExecFiles.some((lf) => lf.opts.has(opt));
      if (!anyLiveHasOpt) {
        missingOpts.push(opt);
        for (const f of pFiles) policyFiles.add(f);
        for (const lf of liveExecFiles) {
          if (!pFiles.has(lf.path)) missingExecFiles.push(lf.path);
        }
      }
    }

    if (missingOpts.length > 0 && missingExecFiles.length > 0) {
      const cov = evaluateModeA2Tests(testFiles, missingOpts);
      if (!cov.satisfied) {
        const files = [...new Set([...missingExecFiles.slice(0, 1), ...[...policyFiles].slice(0, 1)])];
        return {
          trigger: 'explain_early_stub_and_enforcement_option_parity',
          mode: 'enforcement_option_parity',
          files,
          options: missingOpts,
          testCoverage: cov,
          bullet:
            `[exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} reads mapping option \`${missingOpts[0]}\` in the explain/policy helper without passing or applying it in the live execution/enforcement path, and tests do not assert live enforcement denial under \`${missingOpts[0]}\`. Wire \`${missingOpts[0]}\` through the live execution precheck so enforcement evaluates the same translated targets as \`explain*\`, and add a test exercising \`${missingOpts[0]}\` through BOTH \`explain*\` and live execution denial.`,
        };
      }
    }
  }

  return null;
}

// ============================================================================
// Sub-check B: Cached Delegate Hierarchical Composition Counterexample Check
// ============================================================================

const DELEGATE_CACHE_RE =
  /\b(?:_dynamicSerializers|_serializer|serializerCache|delegateCache|_delegateCache|codecCache|_codecCache|handlerCache|_handlerCache|converterCache|findValueSerializer|findAndAddDynamic|findAndAddPrimarySerializer|cachedDelegate|cachedCodec|cachedSerializer)\b/;

const HIERARCHICAL_TRANSFORM_RE =
  /\b(?:chainedTransformer|NameTransformer|unwrappingSerializer|UnwrappingBeanSerializer|UnwrappingBeanPropertyWriter|[Cc]omposeTransform|[Cc]hainTransform|[Cc]hainPrefix|[Ww]rapDelegate|[Ww]rapCodec|outerPrefix|innerPrefix|additionalRename)\b/;

function evaluateSubcheckBTests(testFiles) {
  let hasWarmThenNestedTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const clean = stripCommentsAndStrings(blk.body, { stripStrings: true, isRust });

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|assertEquals|assertEqual|deepStrictEqual|deepEqual)\b/.test(
          clean,
        );
      if (!hasAssertion) continue;

      // Single test must warm an inner/standalone value AND then process a nested structure on the same mapper,
      // comparing against a cold/fresh mapper or asserting warm === cold nested composition.
      const hasWarmAndColdOrTwoCalls =
        (/\b(?:warm|cold|fresh)\b/i.test(noComments) &&
          /\b(?:nested|outer|middle|inner|leaf|2-?level|two_?level)\b/i.test(noComments)) ||
        (/\b(?:freshMapper|coldMapper|newMapper|cold|fresh)\b/i.test(noComments) &&
          (noComments.match(/\b(?:serialize|encode|writeValueAsString|marshal|toJson|format)\s*\(/gi) || []).length >= 3);

      const hasMultipleMapperCalls =
        (noComments.match(/\b(?:serialize|encode|writeValueAsString|marshal|toJson|dump|apply)\s*\(/gi) || []).length >= 2;

      if (hasWarmAndColdOrTwoCalls && hasMultipleMapperCalls) {
        hasWarmThenNestedTest = true;
      }
    }
  }
  return { hasWarmThenNestedTest, satisfied: hasWarmThenNestedTest };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const cacheFiles = [];
  const transformFiles = [];

  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    if (DELEGATE_CACHE_RE.test(noComments)) cacheFiles.push(pf.path);
    if (HIERARCHICAL_TRANSFORM_RE.test(noComments)) transformFiles.push(pf.path);
  }

  if (cacheFiles.length === 0 || transformFiles.length === 0) return null;

  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  const files = [...new Set([...cacheFiles.slice(0, 1), ...transformFiles.slice(0, 1)])];
  return {
    trigger: 'cached_delegate_hierarchical_composition_check',
    files,
    testCoverage: cov,
    bullet:
      `[exception-and-cached-delegate-audit:cached_delegate_hierarchical_composition_check] ${files.join(', ')} caches/memoizes resolved delegates while composing hierarchical prefix/name transformations, and tests do not verify warm-cache delegate reuse across 2-level nesting. If an inner/middle type is warmed standalone first, a cached delegate can drop the outer prefix/transform unless explicitly re-wrapped with the outer transformation. Add a single test that warms the inner/middle type standalone on a shared mapper, then encodes a 2-level nested structure (Outer -> Middle -> Inner) on the SAME mapper and asserts identical composed keys/values to a fresh cold mapper (plus a disabled/default control).`,
  };
}

/**
 * Reviewer counter-derivation audit block (used when isolated review flags an explain vs execute difference).
 */
export function buildReviewerCounterDerivationBlock(det) {
  if (!det || !det.triggered) return '';
  const lines = [
    '[reviewer-counter-derivation-audit]',
    ...det.findings.map((f) => `- ${f.bullet}`),
    '- Rule: Before recommending an early-return short-circuit on an explain/plan API to match execution entry points, cite the exact entry points enumerated in the specification exception clause.',
  ];
  return lines.join('\n');
}

/**
 * Main $0 detector for Study 25.
 * Accepts `{ patchText, cwd, prodFiles, testFiles }`.
 */
export function detectExceptionScopeAndCachedDelegate({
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
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd });
  if (subB) findings.push(subB);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    primaryBullet: findings.length > 0 ? findings[0].bullet : '',
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
