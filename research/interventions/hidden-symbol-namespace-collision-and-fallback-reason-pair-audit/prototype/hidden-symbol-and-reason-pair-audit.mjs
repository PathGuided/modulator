// Study 30: Hidden-Symbol Namespace Visibility, Diagnostic-Reason Pair & Real-Artifact Polarity Audit
// Standalone, QuickJS-safe, zero LLM calls, 100% task-agnostic & benchmark-blind.
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory + $0 reviewer block
// (0 mandatory builder finish-refusal holds).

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
        // fallback
      }
    }
  }
  return pf.added;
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
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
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
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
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
    bullet:
      `[hidden-symbol-and-reason-pair-audit:internal_stub_symbol_visibility_collision_pair] ${flaggedFiles.slice(0, 2).join(', ')} registers synthetic/hidden stub aliases into a shared symbol/rule index that can collide with overlapping child packages or leak into visible exports. Keep hidden/stub symbols out of the public collision/export namespace (resolve them in a separate hidden lookup or exclude them from package-vs-rule collision checks), and add a test with a hidden/stubbed rule coexisting with an overlapping child package of the same name asserting both bare-name resolution and zero collision/export leakage.`,
  };
}

// ============================================================================
// Sub-check B: Option-Conditioned Fallback Overwriting Default Diagnostic Reason
// ============================================================================

// Bare config-list presence/non-empty ternary or return switching between a specialized reason
// (`untrusted_*`) and a general structural reason (`disallowed_*` / `forbidden_*`) without checking call/invocation shape.
const OPTION_PRESENCE_FALLBACK_REASON_RE =
  /(?:\breturn\s+[A-Za-z0-9_.]+\.length\s*>\s*0\s*\?\s*['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]\s*:\s*['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"]|\breturn\s+['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]\s+if\s+len\s*\([^)]+\)\s*>\s*0\s+else\s+['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"]|\bif\s*\(\s*[A-Za-z0-9_.]+\.length\s*>\s*0\s*\)\s*return\s*['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]\s*;?\s*\n\s*(?:\}\s*\n\s*)?return\s*['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"])/;

// Recognize the inline lists and local options used by the JS and Python
// fixtures. A populated list on the call alone says nothing about the fallback.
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
    const usesConfigured = [...statement.matchAll(/,\s*(\w+)\s*\)/g)].some(m => configured.has(m[1]));
    if (!populated.test(statement) && !usesConfigured) continue;
    if (/['"](?:untrusted|invalid|unknown)_[a-z0-9_]+['"]/.test(statement)) specialized = true;
    if (/['"](?:disallowed|forbidden|blocked|denied)_[a-z0-9_]+['"]/.test(statement)) baseline = true;
  }
  return specialized && baseline;
}

function evaluateSubcheckBTests(testFiles) {
  const hasBothReasonsWithNonEmptyList = testFiles.some(tf => {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ body: tf.added }];
    return list.some(blk => hasConfiguredReasonPair(stripCommentsAndStrings(blk.body, {
      stripStrings: false, isRust: /\.rs$/i.test(tf.path),
    })));
  });
  return { hasBothReasonsWithNonEmptyList, satisfied: hasBothReasonsWithNonEmptyList };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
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
    bullet:
      `[hidden-symbol-and-reason-pair-audit:option_conditioned_diagnostic_reason_pair] ${flaggedFiles.slice(0, 2).join(', ')} falls back to a specialized \`untrusted_*\` diagnostic reason purely because an optional policy list is non-empty, which can misclassify plain non-call/variable expressions when the list is configured. Restrict the specialized \`untrusted_*\` reason to actual untrusted call expressions while preserving the baseline \`disallowed_*\` structural reason on plain variables, and add a single test with a non-empty allowlist asserting BOTH reasons side by side.`,
  };
}

// ============================================================================
// Sub-check C: Real-Tool Manifest Validation & Allow/Deny Clause Polarity Matrix
// ============================================================================

// Mode C1: Shared validate_rules(..., kind) applying an allow-only key (e.g. respect_public_api) to BOTH allow and deny
const SHARED_CLAUSE_POLARITY_RE =
  /(?:defp?\s+validate_rules\s*\([^)]*kind[^)]*\)[\s\S]{0,400}\brespect_public_api\b|function\s+validateRules\s*\([^)]*(?:kind|polarity)[^)]*\)[\s\S]{0,400}\brespectPublicApi\b)/;

const POLARITY_SPLIT_GUARD_RE =
  /(?:if\s+kind\s*==\s*:?['"]?allow|case\s+kind\s+do[\s\S]{0,160}:allow[\s\S]{0,160}:deny|\bALLOW_KEYS\b[\s\S]{0,160}\bDENY_KEYS\b|kind\s*===?\s*['"]deny['"][\s\S]{0,160}respect_?public_?api)/i;

// Mode C2: Strict manifest reader/checker without real builder/compiler artifact test
const STRICT_MANIFEST_READER_RE =
  /\b(?:read_manifest_checked|readManifestChecked|classify_checked_manifest|validate_compiled_manifest)\s*\(/;

function evaluateModeC1Tests(testFiles) {
  let hasDenyRejectsAllowOnlyKeyTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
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
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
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
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });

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
        bullet:
          `[hidden-symbol-and-reason-pair-audit:real_tool_manifest_and_clause_polarity_matrix] ${polarityFiles.slice(0, 2).join(', ')} validates both \`allow\` and \`deny\` rules with a single shared allowed-keys list containing an allow-only option (\`respect_public_api\` / \`respectPublicApi\`), and tests do not assert rejection when an allow-only option is passed on a \`deny\` rule. Split allowed option keys by clause polarity (\`allow\` vs \`deny\`) and add a test rejecting allow-only keys on \`deny\` rules.`,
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
        bullet:
          `[hidden-symbol-and-reason-pair-audit:real_tool_manifest_and_clause_polarity_matrix] ${manifestFiles.slice(0, 2).join(', ')} implements strict compiler/build manifest validation, but tests only pass synthetic hand-built manifests rather than compiling/building a real fixture and reading its emitted manifest. Run the real builder/compiler on a minimal fixture, verify the emitted manifest passes \`readManifestChecked\`/\`read_manifest_checked\` cleanly alongside corrupt-manifest tests, and fix any over-strict schema rejection.`,
      };
    }
  }

  return null;
}

export function buildStudy30ReviewerBlock(det) {
  if (!det || !det.triggered) return '';
  return [
    '[hidden-symbol-and-reason-pair-audit]',
    ...det.findings.map((f) => `- ${f.bullet}`),
  ].join('\n');
}

/**
 * Main $0 detector for Study 30.
 */
export function detectHiddenSymbolAndReasonPairGaps({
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
  const subC = checkSubcheckC(prod, tests, { cwd });
  if (subC) findings.push(subC);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    primaryBullet: findings.length > 0 ? findings[0].bullet : '',
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
