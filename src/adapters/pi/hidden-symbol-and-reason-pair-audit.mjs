// Language-agnostic $0-LLM Hidden-Symbol Namespace Visibility, Diagnostic-Reason Pair &
// Real-Artifact Polarity Audit (`hidden-symbol-and-reason-pair-audit`, Study 30 — promoted from
// PR #1006 for non-sprinter / marathoner builds).
//
// Three $0 structural + test-falsification checks (zero hardcoded benchmark/task tokens):
//   1. `internal_stub_symbol_visibility_collision_pair`:
//      Fires when synthetic/hidden stub aliases are inserted into a shared symbol/rule/export
//      index where they can collide with overlapping child packages or leak into visible exports,
//      without an overlapping child-package collision/visibility test.
//   2. `option_conditioned_diagnostic_reason_pair`:
//      Fires when production code switches a diagnostic reason code from a baseline structural
//      reason (`disallowed_*` / `forbidden_*`) to a specialized reason (`untrusted_*` /
//      `invalid_*`) based solely on an option list being non-empty (`list.length > 0`), without
//      a single non-empty-list test asserting BOTH reason codes side by side.
//   3. `real_tool_manifest_and_clause_polarity_matrix`:
//      Fires when `allow` and `deny` rules share a single allowed-keys validator containing an
//      allow-only option (`respect_public_api` / `respectPublicApi`) without a `deny`-rejection
//      test, OR when strict manifest validation is only tested against synthetic fixtures rather
//      than a real compiler/builder-emitted manifest.
//
// Operates strictly on non-sprinter builds as a pre-F0 / post-repair 1-bullet green-test advisory
// (at most twice after a clear and reversal) and/or `$0` isolated-reviewer audit block
// (`<= 2` deliveries/build, `0` mandatory finish holds).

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
  return String(pf?.withContext ?? pf?.added ?? '');
}

function attachPatchContext(patchText, parsedEntries) {
  if (!patchText || !Array.isArray(parsedEntries) || parsedEntries.length === 0) return parsedEntries;
  const contextByPath = new Map();
  let curPath = null;
  let buf = [];
  const flush = () => {
    if (curPath && buf.length > 0) {
      const prev = contextByPath.get(curPath);
      contextByPath.set(curPath, prev ? `${prev}\n${buf.join('\n')}` : buf.join('\n'));
    }
    buf = [];
  };
  for (const line of String(patchText).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flush();
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      curPath = m ? toPosix(m[2].trim()) : null;
      continue;
    }
    if (!curPath) continue;
    if (
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('@@ ') ||
      line.startsWith('\\ No newline')
    ) {
      continue;
    }
    if (line.startsWith('+') || line.startsWith(' ')) {
      buf.push(line.slice(1));
    }
  }
  flush();
  return parsedEntries.map((entry) =>
    contextByPath.has(entry.path) ? { ...entry, withContext: contextByPath.get(entry.path) } : entry,
  );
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
// Sub-check A: Internal/Hidden Stub Symbol Registration Leaking Into Shared Index
// ============================================================================

const STUB_ALIAS_DEF_RE =
  /\b(?:[A-Za-z0-9_]*StubAlias[A-Za-z0-9_]*|[A-Za-z0-9_]*StubBaseName|[A-Za-z0-9_]*HiddenStub[A-Za-z0-9_]*|[A-Za-z0-9_]*SyntheticStub[A-Za-z0-9_]*|__[a-z0-9_]*stub)\b/;

const SHARED_SYMBOL_INDEX_WRITE_RE =
  /(?:\bhashMapAdd\s*\(\s*(?:rules|symbols|exports)\b|\b(?:rules|symbols|symbolMap|exports|exportMap)\s*(?:\[[^\]]+\]\s*=|\.(?:set|add|put)\s*\())/;

function evaluateSubcheckATests(testFiles) {
  let hasOverlappingChildHierarchyTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const hasOverlapChildPkg =
        /\b(?:child_?pkg|childPkg|subpkg|sub_?package|overlapping_?child|childNamespace|child_namespace|nested_?pkg)\b/i.test(
          noComments,
        ) &&
        /\b(?:collisions?|conflicts?|visible|exports|hidden|stub)\b/i.test(noComments);
      const hasAssertion = /\b(?:assert|expect|t\.Error|t\.Fatal|t\.Fail|!=|===)\b/.test(noComments);
      if (hasOverlapChildPkg && hasAssertion) {
        hasOverlappingChildHierarchyTest = true;
      }
    }
  }
  return { hasOverlappingChildHierarchyTest, satisfied: hasOverlappingChildHierarchyTest };
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    if (STUB_ALIAS_DEF_RE.test(noComments) && SHARED_SYMBOL_INDEX_WRITE_RE.test(noComments)) {
      flaggedFiles.push(pf.path);
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckATests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'internal_stub_symbol_visibility_collision_pair',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet: `- [hidden-symbol-and-reason-pair-audit:internal_stub_symbol_visibility_collision_pair] ${flaggedFiles.slice(0, 2).join(', ')} registers synthetic/hidden stub aliases into a shared symbol/rule index that can collide with overlapping child packages or leak into visible exports. Keep hidden/stub symbols out of the public collision/export namespace (resolve them in a separate hidden lookup or exclude them from package-vs-rule collision checks), and add a test with a hidden/stubbed rule coexisting with an overlapping child package of the same name asserting both bare-name resolution and zero collision/export leakage.`,
  };
}

// ============================================================================
// Sub-check B: Option-Conditioned Fallback Overwriting Default Diagnostic Reason
// ============================================================================

const OPTION_PRESENCE_FALLBACK_REASON_RE =
  /(?:\breturn\s+[A-Za-z0-9_.]+\.length\s*>\s*0\s*\?\s*['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]\s*:\s*['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"]|\breturn\s+['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]\s+if\s+len\s*\([^)]+\)\s*>\s*0\s+else\s+['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"]|\bif\s*\(\s*[A-Za-z0-9_.]+\.length\s*>\s*0\s*\)\s*return\s*['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]\s*;?\s*\n\s*(?:\}\s*\n\s*)?return\s*['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"])/;

function hasConfiguredReasonPair(body) {
  const populated = /\[\s*['"][^'"]+['"]/;
  const configured = new Set();
  let specialized = false;
  let baseline = false;
  for (const statement of body.split(/[;\n]/)) {
    const binding = /^\s*(?:(?:const|let|var)\s+)?(\w+)\s*=\s*(.+)/.exec(statement);
    if (binding) {
      if (populated.test(binding[2])) configured.add(binding[1]);
      else configured.delete(binding[1]);
    }
    if (!/\b(?:assert\w*|expect)\b/.test(statement)) continue;
    const usesConfigured = [...statement.matchAll(/,\s*(\w+)\s*\)/g)].some((m) => configured.has(m[1]));
    if (!populated.test(statement) && !usesConfigured) continue;
    if (/['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]/.test(statement)) specialized = true;
    if (/['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"]/.test(statement)) baseline = true;
  }
  return specialized && baseline;
}

function evaluateSubcheckBTests(testFiles) {
  const hasBothReasonsWithNonEmptyList = testFiles.some((tf) => {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ body: tf.added }];
    return list.some((blk) =>
      hasConfiguredReasonPair(
        stripCommentsAndStrings(blk.body, {
          stripStrings: false,
          filePath: tf.path,
        }),
      ),
    );
  });
  return { hasBothReasonsWithNonEmptyList, satisfied: hasBothReasonsWithNonEmptyList };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    if (OPTION_PRESENCE_FALLBACK_REASON_RE.test(noComments)) {
      flaggedFiles.push(pf.path);
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'option_conditioned_diagnostic_reason_pair',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet: `- [hidden-symbol-and-reason-pair-audit:option_conditioned_diagnostic_reason_pair] ${flaggedFiles.slice(0, 2).join(', ')} falls back to a specialized \`untrusted_*\` diagnostic reason purely because an optional policy list is non-empty, which can misclassify plain non-call/variable expressions when the list is configured. Restrict the specialized \`untrusted_*\` reason to actual untrusted call expressions while preserving the baseline \`disallowed_*\` structural reason on plain variables, and add a single test with a non-empty allowlist asserting BOTH reasons side by side.`,
  };
}

// ============================================================================
// Sub-check C: Real-Tool Manifest Validation & Allow/Deny Clause Polarity Matrix
// ============================================================================

const SHARED_CLAUSE_POLARITY_RE =
  /(?:defp?\s+validate_rules\s*\([^)]*kind[^)]*\)[\s\S]{0,400}\brespect_public_api\b|function\s+validateRules\s*\([^)]*(?:kind|polarity)[^)]*\)[\s\S]{0,400}\brespectPublicApi\b)/;

const POLARITY_SPLIT_GUARD_RE =
  /(?:if\s+kind\s*==\s*:?['"]?allow|case\s+kind\s+do[\s\S]{0,160}:allow[\s\S]{0,160}:deny|\bALLOW_KEYS\b[\s\S]{0,160}\bDENY_KEYS\b|kind\s*===?\s*['"]deny['"][\s\S]{0,160}respect_?public_?api)/i;

const STRICT_MANIFEST_READER_RE =
  /\b(?:read_manifest_checked|readManifestChecked|classify_checked_manifest|validate_compiled_manifest)\s*\(/;

function evaluateModeC1Tests(testFiles) {
  let hasDenyRejectsAllowOnlyKeyTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const testsDenyWithAllowKey =
        /\bdeny\b/i.test(noComments) &&
        /\b(?:respect_public_api|respectPublicApi)\b/.test(noComments) &&
        /\b(?:error|errors|invalid|reject|assertRaises|assert\.throws|len\(|length)\b/i.test(noComments);
      if (testsDenyWithAllowKey) hasDenyRejectsAllowOnlyKeyTest = true;
    }
  }
  return { hasDenyRejectsAllowOnlyKeyTest, satisfied: hasDenyRejectsAllowOnlyKeyTest };
}

function evaluateModeC2Tests(testFiles) {
  let hasRealCompiledManifestTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const buildsRealManifest =
        /\b(?:buildFixture|compileFixture|run_compile|mix\s+compile|System\.cmd|execFileSync|subprocess\.run)\b/i.test(
          noComments,
        ) &&
        /\b(?:read_manifest_checked|readManifestChecked|validate_manifest|manifest)\b/i.test(noComments);
      if (buildsRealManifest) hasRealCompiledManifestTest = true;
    }
  }
  return { hasRealCompiledManifestTest, satisfied: hasRealCompiledManifestTest };
}

function checkSubcheckC(prodFiles, testFiles, { cwd = null } = {}) {
  const polarityFiles = [];
  const manifestFiles = [];

  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });

    if (SHARED_CLAUSE_POLARITY_RE.test(noComments) && !POLARITY_SPLIT_GUARD_RE.test(noComments)) {
      polarityFiles.push(pf.path);
    }
    if (STRICT_MANIFEST_READER_RE.test(noComments)) {
      manifestFiles.push(pf.path);
    }
  }

  if (polarityFiles.length > 0) {
    const cov = evaluateModeC1Tests(testFiles);
    if (!cov.satisfied) {
      return {
        trigger: 'real_tool_manifest_and_clause_polarity_matrix',
        mode: 'clause_polarity_asymmetry',
        files: polarityFiles.slice(0, 2),
        testCoverage: cov,
        bullet: `- [hidden-symbol-and-reason-pair-audit:real_tool_manifest_and_clause_polarity_matrix] ${polarityFiles.slice(0, 2).join(', ')} validates both \`allow\` and \`deny\` rules with a single shared allowed-keys list containing an allow-only option (\`respect_public_api\` / \`respectPublicApi\`), and tests do not assert rejection when an allow-only option is passed on a \`deny\` rule. Split allowed option keys by clause polarity (\`allow\` vs \`deny\`) and add a test rejecting allow-only keys on \`deny\` rules.`,
      };
    }
  }

  if (manifestFiles.length > 0) {
    const cov = evaluateModeC2Tests(testFiles);
    if (!cov.satisfied) {
      return {
        trigger: 'real_tool_manifest_and_clause_polarity_matrix',
        mode: 'real_manifest_artifact',
        files: manifestFiles.slice(0, 2),
        testCoverage: cov,
        bullet: `- [hidden-symbol-and-reason-pair-audit:real_tool_manifest_and_clause_polarity_matrix] ${manifestFiles.slice(0, 2).join(', ')} implements strict compiler/build manifest validation, but tests only pass synthetic hand-built manifests rather than compiling/building a real fixture and reading its emitted manifest. Run the real builder/compiler on a minimal fixture, verify the emitted manifest passes \`readManifestChecked\`/\`read_manifest_checked\` cleanly alongside corrupt-manifest tests, and fix any over-strict schema rejection.`,
      };
    }
  }

  return null;
}

/**
 * Analyze workspace or explicit patch diff for hidden stub symbol namespace collisions,
 * option-conditioned fallback diagnostic reasons, and clause-polarity / real-manifest test gaps.
 */
export function analyzeHiddenSymbolAndReasonPair({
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
      const parsed = attachPatchContext(patchText, parseUnifiedPatch(patchText));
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
  const subC = checkSubcheckC(prod, tests, { cwd });
  if (subC) findings.push(subC);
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
            '[hidden-symbol-and-reason-pair-audit] Unverified hidden-symbol collision, option-conditioned diagnostic reason, or clause-polarity/manifest test gap(s):',
            ...bullets,
            'Verify hidden-symbol namespace isolation, side-by-side configured diagnostic reasons, and asymmetric clause-polarity / real-manifest checks before approving.',
          ].join('\n')
        : '',
  };
}

export function formatHiddenSymbolAndReasonPairAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createHiddenSymbolAndReasonPairTracker() {
  let deliveries = 0;
  let clearedSinceLastDelivery = false;

  const observeCleanIfClear = (snapshot) => {
    if (deliveries === 1 && snapshot && !snapshot.triggered) {
      clearedSinceLastDelivery = true;
    }
  };

  const canDeliver = () => deliveries === 0 || (deliveries === 1 && clearedSinceLastDelivery);

  return {
    reset() {
      deliveries = 0;
      clearedSinceLastDelivery = false;
    },
    observeSnapshot(snapshot) {
      observeCleanIfClear(snapshot);
    },
    peekFirstGreenBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    peekRepairBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markRepairNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    getState() {
      return {
        greenNoteDelivered: deliveries > 0,
        deliveries,
        clearedSinceLastDelivery,
      };
    },
  };
}
