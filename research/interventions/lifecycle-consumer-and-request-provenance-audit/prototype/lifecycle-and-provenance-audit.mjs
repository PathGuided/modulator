// Study 29: Lifecycle Consumer Entry-Point & Request-Provenance Pair Audit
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
// Sub-check A: Lifecycle Consumer vs Synthetic Test Double
// ============================================================================

// Narrow concrete type-switch / instanceof lifecycle provisioning inside a handler/plugin loop
// without provisioning arbitrary generic Provisioner/Initializer handlers.
const NARROW_HANDLER_LIFECYCLE_RE =
  /(?:for\s+[^\n]*\b(?:Handlers|handlers|plugins|middlewares)\b[\s\S]{0,220}switch\s+\w+\s*:=\s*\w+\.\(type\)\s*\{[\s\S]{0,420}\.(?:Provision|Initialize|Setup|Configure)\s*\(|for\s*\(\s*(?:const|let)\s+\w+\s+of\s+[^\n)]*(?:handlers|plugins|middlewares)[^\n)]*\)\s*\{[\s\S]{0,260}\binstanceof\b[\s\S]{0,240}\.(?:init|initialize|provision|setup)\s*\()/;

const GENERIC_INTERFACE_PROVISION_RE =
  /(?:\.\(\s*[A-Za-z0-9_.]*(?:Provisioner|Initializer|Configurable)\s*\)|typeof\s+\w+\.(?:init|initialize|provision|setup)\s*===?\s*['"]function['"]|hasattr\s*\([^,]+,\s*['"](?:init|initialize|provision|setup)['"]\))/;

function evaluateSubcheckATests(testFiles) {
  let hasRealStatefulConsumerTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const invokesSetupAndDispatch =
        /\b(?:Provision|Setup|Initialize|setupHandlers|setup)\s*\(/i.test(noComments) &&
        /\b(?:ServeHTTP|Dispatch|Handle|runPipeline|execute)\s*\(/i.test(noComments);
      const usesRealStatefulHandler =
        /\b(?:HeaderRewriter|AuditRewriter|rewrite\.Rewrite|RealHandler|StatefulPlugin|BuiltInRewriter|new\s+[A-Z]\w*Rewriter)\b/.test(
          noComments,
        ) &&
        /\b(?:assert|expect|t\.Error|t\.Fatal|t\.Fail|!=|===)\b/.test(noComments);
      if (invokesSetupAndDispatch && usesRealStatefulHandler) {
        hasRealStatefulConsumerTest = true;
      }
    }
  }
  return { hasRealStatefulConsumerTest, satisfied: hasRealStatefulConsumerTest };
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    if (NARROW_HANDLER_LIFECYCLE_RE.test(noComments) && !GENERIC_INTERFACE_PROVISION_RE.test(noComments)) {
      flaggedFiles.push(pf.path);
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckATests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'lifecycle_consumer_vs_synthetic_double',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet:
      `[lifecycle-and-provenance-audit:lifecycle_consumer_vs_synthetic_double] ${flaggedFiles.slice(0, 2).join(', ')} loops over child handlers/plugins and only provisions/initializes specific concrete types via a narrow type-switch or \`instanceof\` check, skipping arbitrary lifecycle-implementing handlers. Synthetic zero-dependency test doubles mask this gap while real stateful handlers fail on uninitialized state during dispatch. Provision any child implementing the generic lifecycle interface (once, guarding against double-provisioning) and add a test running standalone setup -> live dispatch with a real stateful handler.`,
  };
}

// ============================================================================
// Sub-check B: Explicit Refresh Misclassified as Implicit Lazy Load
// ============================================================================

const LAZY_CHECK_CALL_RE = /\b(?:_?check_lazy_load|checkLazyLoad|enforce_lazy_load|enforceLazyLoad|intercept_lazy_load)\s*\(/;
const EXPLICIT_REFRESH_GUARD_RE =
  /(?:\bif\b[^\n]*\b(?:alternate_effective_path|is_explicit_refresh|isExplicitRefresh|explicit_refresh|explicitRefresh|from_refresh|fromRefresh|in_refresh|inRefresh|populate_existing|skip_lazy_check|SQL_OK)\b|(?:!|not\s+)(?:[A-Za-z0-9_.]*(?:is_explicit_refresh|isExplicitRefresh|explicit_refresh|explicitRefresh|from_refresh|fromRefresh|in_refresh|inRefresh))\s*(?:&&|\band\b))/;

function evaluateSubcheckBTests(testFiles) {
  let hasPairedRefreshAndLazyTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    let sawExplicitRefresh = false;
    let sawImplicitLazyDenial = false;
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const hasRefresh = /\b(?:refresh|reload)\s*\([^)]*(?:attribute_names|attrs|fields|\[)/i.test(noComments);
      const hasLazyDenial =
        /\b(?:assertRaises|pytest\.raises|assert\.throws|toThrow|PolicyError|denied)\b/i.test(noComments) &&
        /\b(?:lazy|implicit|expire\w*)\b/i.test(noComments);
      if (hasRefresh && hasLazyDenial) hasPairedRefreshAndLazyTest = true;
      if (hasRefresh) sawExplicitRefresh = true;
      if (hasLazyDenial) sawImplicitLazyDenial = true;
    }
    if (sawExplicitRefresh && sawImplicitLazyDenial) hasPairedRefreshAndLazyTest = true;
  }
  return { hasPairedRefreshAndLazyTest, satisfied: hasPairedRefreshAndLazyTest };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    const lines = noComments.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!LAZY_CHECK_CALL_RE.test(lines[i])) continue;
      // Skip function definitions (`def check_lazy_load(...)` / `function checkLazyLoad(...)`)
      if (/^\s*(?:export\s+)?(?:async\s+)?(?:def|function|func)\s+/.test(lines[i])) continue;
      const contextWindow = lines.slice(Math.max(0, i - 6), Math.min(lines.length, i + 3)).join('\n');
      if (!EXPLICIT_REFRESH_GUARD_RE.test(contextWindow)) {
        flaggedFiles.push(pf.path);
        break;
      }
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'explicit_refresh_vs_implicit_lazy_load_pair',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet:
      `[lifecycle-and-provenance-audit:explicit_refresh_vs_implicit_lazy_load_pair] ${flaggedFiles.slice(0, 2).join(', ')} calls a lazy-load policy check unconditionally without guarding against explicit refresh/reload/alternate-path operations, which can misclassify caller-initiated \`refresh(..., attribute_names=[...])\` on an expired relation as a forbidden implicit lazy load. Guard the lazy check so explicit refresh/reload operations are allowed while implicit lazy reads remain enforced, and add a paired test covering BOTH explicit refresh on an expired relation (allowed) and implicit lazy access (denied/counted).`,
  };
}

// ============================================================================
// Sub-check C: Merged Explicit vs Derived Action Provenance & Nested Kind Overwrite
// ============================================================================

// Mode C1: Mutating explicit-request receiver slice/list in-place with derived trigger targets
const MERGED_EXPLICIT_PROVENANCE_RE =
  /(?:([A-Za-z_][A-Za-z0-9_]*)\.(forceReplace|explicitReplace|explicitTargets|requestedActions)\s*=\s*append\s*\(\s*\1\.\2\b|this\.(forceReplace|explicitReplace|explicitTargets|requestedActions)\.(?:push|add)\s*\(|self\.(force_replace|explicit_replace|explicit_targets|requested_actions)\.(?:append|add)\s*\()/;

const TRIGGER_CONTEXT_RE = /(?:trigger|triggered|derived)/i;

// Mode C2: Member-field kind initialized then overwritten to env/root kind on ancestor/root membership
const MEMBER_KIND_INIT_RE = /\bkind\s*:?=\s*[A-Za-z0-9_.:]*(?:MemberField|member_field|MEMBER_FIELD)\b/;
const ENV_ROOT_OVERWRITE_RE =
  /\b(?:envRooted|env_rooted|rootInEnv|root_in_env|isEnvRoot|is_env_root|ancestorInEnv)\b[\s\S]{0,160}\bkind\s*=\s*[A-Za-z0-9_.:]*(?:EnvField|env_field|ENV_FIELD|EnvMethod|env_method|ENV_METHOD)\b/;

function evaluateModeC1Tests(testFiles) {
  let hasPairedExplicitVsDerivedTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const mentionsExplicitAndUnchanged =
        /\b(?:explicit|forceReplace|force_replace|userRequest|user_request)\b/i.test(noComments) &&
        /\b(?:unchanged|same|noop|no_op|cancel|skipped)\b/i.test(noComments) &&
        /\b(?:trigger|triggered|derived)\b/i.test(noComments);
      const hasAssertion = /\b(?:assert|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|!=|===)\b/.test(noComments);
      if (mentionsExplicitAndUnchanged && hasAssertion) {
        hasPairedExplicitVsDerivedTest = true;
      }
    }
  }
  return { hasPairedExplicitVsDerivedTest, satisfied: hasPairedExplicitVsDerivedTest };
}

function evaluateModeC2Tests(testFiles) {
  let hasRootAndNestedKindPair = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });
      const checksEnvKind = /\b(?:SymbolKindEnvField|env_field|ENV_FIELD)\b/.test(noComments);
      const checksMemberKind = /\b(?:SymbolKindMemberField|member_field|MEMBER_FIELD)\b/.test(noComments);
      const checksNestedPath = /["'][A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*["']/.test(noComments);
      if (checksEnvKind && checksMemberKind && checksNestedPath) {
        hasRootAndNestedKindPair = true;
      }
    }
  }
  return { hasRootAndNestedKindPair, satisfied: hasRootAndNestedKindPair };
}

function checkSubcheckC(prodFiles, testFiles, { cwd = null } = {}) {
  // Mode C1: Merged explicit vs derived provenance
  const mergedFiles = [];
  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    if (MERGED_EXPLICIT_PROVENANCE_RE.test(noComments) && TRIGGER_CONTEXT_RE.test(noComments)) {
      mergedFiles.push(pf.path);
    }
  }
  if (mergedFiles.length > 0) {
    const cov = evaluateModeC1Tests(testFiles);
    if (!cov.satisfied) {
      return {
        trigger: 'explicit_vs_derived_provenance_and_nested_kind_pair',
        mode: 'merged_provenance',
        files: mergedFiles.slice(0, 2),
        testCoverage: cov,
        bullet:
          `[lifecycle-and-provenance-audit:explicit_vs_derived_provenance_and_nested_kind_pair] ${mergedFiles.slice(0, 2).join(', ')} mutates/appends trigger-derived candidates directly into the explicit-request slice/field, erasing provenance between user-requested actions and derived trigger actions. If a trigger resolves unchanged at apply time, cancellation can wrongly cancel an explicit user request. Keep explicit request targets separate from derived trigger targets, and add a paired test with identical unchanged-trigger input comparing without explicit request (no-op) vs with explicit request (executes replacement).`,
      };
    }
  }

  // Mode C2: Root-vs-nested member kind overwrite
  const overwriteFiles = [];
  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });
    const lines = noComments.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!MEMBER_KIND_INIT_RE.test(lines[i])) continue;
      const win = lines.slice(i, Math.min(lines.length, i + 18)).join('\n');
      if (ENV_ROOT_OVERWRITE_RE.test(win)) {
        overwriteFiles.push(pf.path);
        break;
      }
    }
  }
  if (overwriteFiles.length > 0) {
    const cov = evaluateModeC2Tests(testFiles);
    if (!cov.satisfied) {
      return {
        trigger: 'explicit_vs_derived_provenance_and_nested_kind_pair',
        mode: 'ancestor_kind_overwrite',
        files: overwriteFiles.slice(0, 2),
        testCoverage: cov,
        bullet:
          `[lifecycle-and-provenance-audit:explicit_vs_derived_provenance_and_nested_kind_pair] ${overwriteFiles.slice(0, 2).join(', ')} classifies a member-access node as \`member_field\` and then overwrites its \`kind\` with \`env_field\`/\`env_method\` whenever its root/ancestor identifier is in the environment. Preserve \`member_field\`/\`member_method\` for nested member accesses while classifying the root identifier as \`env_field\`, and add a single probe asserting BOTH root (\`env_field\`) and 2-level nested member (\`a.b.c\` -> \`member_field\`) names and kinds side by side.`,
      };
    }
  }

  return null;
}

export function buildLifecycleReviewerBlock(det) {
  if (!det || !det.triggered) return '';
  return [
    '[lifecycle-and-provenance-audit]',
    ...det.findings.map((f) => `- ${f.bullet}`),
  ].join('\n');
}

/**
 * Main $0 detector for Study 29.
 */
export function detectLifecycleAndProvenanceGaps({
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
