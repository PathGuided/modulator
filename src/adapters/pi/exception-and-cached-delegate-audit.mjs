// Language-agnostic $0-LLM Exception-Scope, Enforcement-Option Parity & Cached-Delegate
// Counterexample Audit (`exception-and-cached-delegate-audit`, Study 25 — promoted from PR #1000).
//
// Three $0 structural + test-falsification checks (zero hardcoded benchmark/task tokens):
//   1. `explain_early_stub_and_enforcement_option_parity` (mode `early_stub_return`):
//      Fires when an `explain*`/`plan*`/`inspect*` function returns an early hardcoded zero/false
//      stub (`has*: false`, zero counts, empty arrays) on a budget/limit guard before structural
//      analysis, without an over-budget structural metadata test.
//   2. `explain_early_stub_and_enforcement_option_parity` (mode `enforcement_option_parity`):
//      Fires when a translation/rewrite mapping option (`*_translate_map`, `*_rewrite_map`,
//      `*TranslateMap`, `*RewriteMap`) is applied in `explain*`/policy helpers while omitted from
//      modified live execution/enforcement paths, without a live enforcement denial test.
//   3. `cached_delegate_hierarchical_composition_check`:
//      Fires when production code pairs delegate caching/memoization with hierarchical prefix/name
//      transformation composition without a single warm-inner-then-2-level-nested test on the same
//      shared mapper compared against a fresh cold mapper.
//
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory (`<= 1` delivery/build)
// and/or evidence-gated `$0` isolated-reviewer counter-derivation audit block (`<= 2` deliveries/build,
// `0` mandatory finish holds).

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { parseUnifiedPatch, stripCommentsAndStrings } from './boundary-purity-audit.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|ex|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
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

function loadCheckoutSource(pf, cwd) {
  if (cwd && pf?.path && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (typeof disk === 'string') {
      return pf.path.endsWith('.rs') ? splitRustInlineTestTail(disk, pf.path).prodSource : disk;
    }
  }
  return String(pf?.added ?? '');
}

function collectWorkspaceProdAndTestChanges(cwd, baseRef = 'HEAD') {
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
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { ...entry, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { inlineTestSource } = splitRustInlineTestTail(diskText, entry.path);
        prodByPath.set(entry.path, entry);
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isTestOrFixturePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) {
          prodByPath.set(rel, { path: rel, isTest: false, added: prodSource, removed: '' });
        }
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

// ============================================================================
// Sub-check A1: Early Budget/Limit Stub Return Inside explain* / plan* / inspect*
// ============================================================================

const BUDGET_GUARD_RE =
  /(?:\b(?:budgetMode|budget_mode|budget|max_?bytes|maxBytes|source_?bytes|sourceBytes|max_?size|maxSize|size_?limit|sizeLimit|byte_?limit|byteLimit)\b[\s\S]{0,240}(?:>|>=|exceeded|abort|enforce)|(?:>|>=)\s*(?:[A-Za-z0-9_.]*(?:max_?bytes|maxBytes|source_?bytes|sourceBytes|max_?size|maxSize|size_?limit|sizeLimit|byte_?limit|byteLimit)))/i;

function extractExplainBodies(code, isPy) {
  const bodies = [];
  const lines = code.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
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
      for (let j = i + 1; j < Math.min(lines.length, i + 180); j += 1) {
        const cur = lines[j];
        if (cur.trim() && (cur.match(/^[ \t]*/) || [''])[0].length <= baseIndent && !/^[ \t]*[#@)]/.test(cur)) {
          break;
        }
        collected.push(cur);
      }
    } else {
      let depth = 0;
      let started = false;
      for (let j = i; j < Math.min(lines.length, i + 260); j += 1) {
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
  const idx = body.search(BUDGET_GUARD_RE);
  if (idx < 0) return false;
  const window = body.slice(idx, idx + 1500);
  const retIdx = window.search(/\breturn\s*\{/);
  if (retIdx < 0) return false;
  const retSlice = window.slice(retIdx, retIdx + 900);

  let stubSignals = 0;
  if (/(?:["']?has[A-Z_][A-Za-z0-9_]*["']?\s*:\s*(?:false|False)\b)/.test(retSlice)) stubSignals += 1;
  if (
    /(?:["']?(?:total[A-Z_]\w*|[a-z_]+_count|[a-z]+Count|maxDepth|max_depth|nodeCount|ruleCount|block_count)["']?\s*:\s*0\b)/.test(
      retSlice,
    )
  ) {
    stubSignals += 1;
  }
  if (/:\s*\[\s*\]/.test(retSlice)) stubSignals += 1;
  return stubSignals >= 2;
}

function evaluateModeA1Tests(testFiles) {
  let hasOverBudgetStructuralTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const callsExplain = /\b[A-Za-z0-9_]*(?:explain|plan)[A-Za-z0-9_]*\s*\(/i.test(noComments);
      const assertsNonEmptyViolation =
        /(?:\b(?:violations|enforcedViolations)\b[\s\S]{0,40}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0|,\s*[1-9]\d*\)|\.length\s*===?\s*[1-9]\d*|\[\s*0\s*\])|\blen\s*\([^)]*violations[^)]*\)\s*(?:>=?\s*1|>\s*0|==\s*[1-9]\d*)|\bexceeded\b[\s\S]{0,30}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\b(?:SOURCE_BYTES_EXCEEDED|MAX_BYTES_EXCEEDED|BUDGET_EXCEEDED|budget_exceeded)\b)/.test(
          noComments,
        );
      const assertsPopulatedStructure =
        /(?:\bhas[A-Z_][A-Za-z0-9_]*\b[\s\S]{0,60}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\bassertTrue\s*\([^)]*has[A-Z_][A-Za-z0-9_]*|\b(?:ruleCount|block_count|totalSelectors|nodeCount|sections|blocks)\b[\s\S]{0,40}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0))/.test(
          noComments,
        );
      if (callsExplain && assertsNonEmptyViolation && assertsPopulatedStructure) {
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
  /(?:^|\/)polic(?:y|ies)[A-Za-z0-9_.-]*\.|\b(?:def\s+[a-z0-9_]*explain[a-z0-9_]*|function\s+[a-z0-9_]*explain[a-z0-9_]*|func\s+(?:\([^)]+\)\s*)?[A-Za-z0-9_]*Explain[A-Za-z0-9_]*)\b/i;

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
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const mentionsOpt = optNames.some((opt) => noComments.includes(opt));
      if (!mentionsOpt) continue;

      const exercisesLiveExec =
        /\b(?:execute|exec_driver_sql|runRequest|runQuery|run_query|enforce|dispatch|connection\.)\s*\(/i.test(
          noComments,
        );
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
  const stubFiles = [];
  const stubFns = [];
  for (const pf of prodFiles) {
    const src = loadCheckoutSource(pf, cwd);
    const isPy = /\.py$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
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
        bullet: `- [exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} (${fns.join(', ')}) returns an early hardcoded zero/false stub inside an explain/plan entry point when a budget/limit is breached, skipping structural analysis, and tests do not verify over-budget structural metadata. Check the spec's exact entry-point exception clause (only explicitly listed execution entry points may short-circuit) and add a test calling \`${fns[0]}\` on an input that simultaneously breaches the limit AND contains real structure, asserting both the violation and populated structural metadata (\`has* === true\` / non-zero counts).`,
      };
    }
  }

  const policyExplainOpts = new Map();
  const liveExecFiles = [];

  for (const pf of prodFiles) {
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    const opts = extractTranslationMapOptions(noComments);

    const isPolicyOrExplain =
      EXPLAIN_OR_POLICY_HELPER_RE.test(pf.path) || EXPLAIN_OR_POLICY_HELPER_RE.test(noComments);
    const isLiveExecFile =
      LIVE_EXEC_FILE_OR_FN_RE.test(pf.path) ||
      (/\b(?:execute|runRequest|runQuery|enforce|dispatch)\s*\(/.test(noComments) &&
        !/(?:^|\/)polic(?:y|ies)/i.test(pf.path));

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
          bullet: `- [exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} reads mapping option \`${missingOpts[0]}\` in the explain/policy helper without passing or applying it in the live execution/enforcement path, and tests do not assert live enforcement denial under \`${missingOpts[0]}\`. Wire \`${missingOpts[0]}\` through the live execution precheck so enforcement evaluates the same translated targets as \`explain*\`, and add a test exercising \`${missingOpts[0]}\` through BOTH \`explain*\` and live execution denial.`,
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
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const clean = stripCommentsAndStrings(blk.body, { stripStrings: true, filePath: tf.path });

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|assertEquals|assertEqual|deepStrictEqual|deepEqual)\b/.test(
          clean,
        );
      if (!hasAssertion) continue;

      const hasWarmAndColdOrTwoCalls =
        (/\b(?:warm|cold|fresh)\b/i.test(noComments) &&
          /\b(?:nested|outer|middle|inner|leaf|2-?level|two_?level)\b/i.test(noComments)) ||
        (/\b(?:freshMapper|coldMapper|newMapper|cold|fresh)\b/i.test(noComments) &&
          (noComments.match(/\b(?:serialize|encode|writeValueAsString|marshal|toJson|format)\s*\(/gi) || []).length >=
            3);

      const hasMultipleMapperCalls =
        (noComments.match(/\b(?:serialize|encode|writeValueAsString|marshal|toJson|dump|apply)\s*\(/gi) || []).length >=
        2;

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
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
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
    bullet: `- [exception-and-cached-delegate-audit:cached_delegate_hierarchical_composition_check] ${files.join(', ')} caches/memoizes resolved delegates while composing hierarchical prefix/name transformations, and tests do not verify warm-cache delegate reuse across 2-level nesting. If an inner/middle type is warmed standalone first, a cached delegate can drop the outer prefix/transform unless explicitly re-wrapped with the outer transformation. Add a single test that warms the inner/middle type standalone on a shared mapper, then encodes a 2-level nested structure (Outer -> Middle -> Inner) on the SAME mapper and asserts identical composed keys/values to a fresh cold mapper (plus a disabled/default control).`,
  };
}

/**
 * Analyze workspace or explicit patch diff for explain early-stub short-circuits,
 * enforcement mapping-option parity gaps, and warm cached-delegate composition hazards.
 */
export function analyzeExceptionScopeAndCachedDelegate({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = parseUnifiedPatch(patchText);
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceProdAndTestChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const findings = [];
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd });
  if (subB) findings.push(subB);
  const bullets = findings.map((f) => f.bullet);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    bullets,
    primaryBullet: bullets[0] ?? '',
    auditBlock:
      bullets.length > 0
        ? [
            '[exception-and-cached-delegate-audit] Unverified diagnostic exception-scope, enforcement-option parity, or cached-delegate composition gap(s):',
            ...bullets,
            '- Counter-derivation rule: Before recommending an early-return short-circuit on an explain/plan API to match execution entry points, cite the exact entry points enumerated in the specification exception clause.',
          ].join('\n')
        : '',
  };
}

export function formatExceptionAndCachedDelegateAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createExceptionAndCachedDelegateTracker() {
  let greenNoteDelivered = false;

  return {
    reset() {
      greenNoteDelivered = false;
    },
    peekFirstGreenBullets(snapshot) {
      if (greenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      greenNoteDelivered = true;
    },
    peekRepairBullets(snapshot) {
      if (greenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markRepairNoteDelivered() {
      greenNoteDelivered = true;
    },
    getState() {
      return { greenNoteDelivered };
    },
  };
}
