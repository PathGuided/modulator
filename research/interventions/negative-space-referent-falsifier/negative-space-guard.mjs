// $0-LLM (<3ms) Negative-Space Referent Falsifier Guard.
//
// Targets the Git OID / Conan package-reference blind spot where builders treat "invalid
// input testing" as a single boolean bucket—writing happy-path tests plus one malformed-
// syntax test—while omitting **syntactically well-formed identifiers referencing
// nonexistent, tombstoned/revoked, dangling-target, or out-of-scope entities**.

const SOURCE_FILE_RE = /^src\/.+\.[cm]?[jt]sx?$/i;
const TEST_FILE_RE = /^(?:tests?|__tests__)\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/i;

const SYNTAX_FAILURE_CODE_RE =
  /\b(?:INVALID_[A-Z0-9_]+|MALFORMED_[A-Z0-9_]+)\b/g;
const SEMANTIC_FAILURE_CODE_RE =
  /\b(?:MISSING_[A-Z0-9_]+|UNKNOWN_[A-Z0-9_]+|UNDEFINED_[A-Z0-9_]+|DANGLING_[A-Z0-9_]+|BROKEN_[A-Z0-9_]+|INACTIVE_[A-Z0-9_]+|DELETED_[A-Z0-9_]+|RELEASE_YANKED|ORG_ARCHIVED|ORG_NOT_FOUND|PROJECT_NOT_FOUND|BUILD_NOT_FOUND|PACKAGE_NOT_FOUND|PRINCIPAL_NOT_FOUND|RESOURCE_NOT_FOUND|TARGET_NOT_FOUND|MANIFEST_UNKNOWN|MANIFEST_QUARANTINED|BLOB_UNKNOWN_OR_MISMATCH|NON_COMPOSITE_INTERMEDIATE|IMPOSSIBLE_CALENDAR_DATE|INCOMPATIBLE_FRAGMENT_TYPE|FRAGMENT_CYCLE_DETECTED|CROSS_ACCOUNT_DENIED|ACCOUNT_SUSPENDED_OR_MISSING|AMBIGUOUS_OID_PREFIX|TOKEN_EXPIRED|BAD_SIGNATURE|DUPLICATE_PRIMARY_KEY)\b/g;

const GRAMMAR_CHECK_RE =
  /\.(?:test|exec|match)\s*\(|\bRegExp\b|\.startsWith\s*\(|\.split\s*\(/;
const STORE_LOOKUP_RE =
  /\.(?:get|has|lookup[A-Za-z0-9_$]*|getRelease|resolveAbbrev|areTypesCompatible|hasCrossAccountGrant|getObject|getKey|getAccount|getPrincipal|getResource|getOrg|getProject|getBuild|getManifest|getBlob)\s*\(|\bObject\.hasOwn\s*\(|\bArray\.isArray\s*\(/;

export function detectTwoStageReferentResolver(workspaceFiles) {
  let hasGrammar = false;
  let hasLookup = false;
  const syntaxCodes = new Set();
  const semanticCodes = new Set();
  let resolverPath = null;

  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!SOURCE_FILE_RE.test(filePath)) continue;
    const src = String(content ?? '');
    for (const m of src.matchAll(SYNTAX_FAILURE_CODE_RE)) syntaxCodes.add(m[0]);
    for (const m of src.matchAll(SEMANTIC_FAILURE_CODE_RE)) semanticCodes.add(m[0]);

    const isBoilerplate =
      filePath.includes('/diagnostics/') ||
      filePath.includes('/config/') ||
      filePath.includes('/types/') ||
      filePath.includes('/utils/') ||
      filePath === 'src/index.mjs';
    if (!isBoilerplate) {
      if (GRAMMAR_CHECK_RE.test(src)) hasGrammar = true;
      if (STORE_LOOKUP_RE.test(src)) hasLookup = true;
      if (GRAMMAR_CHECK_RE.test(src) && STORE_LOOKUP_RE.test(src) && !resolverPath) {
        resolverPath = filePath;
      } else if (!resolverPath && SYNTAX_FAILURE_CODE_RE.test(src)) {
        resolverPath = filePath;
      }
      SYNTAX_FAILURE_CODE_RE.lastIndex = 0;
    }
  }

  return {
    applicable: hasGrammar && hasLookup && syntaxCodes.size >= 1 && semanticCodes.size >= 1,
    resolverPath: resolverPath ?? 'src/index.mjs',
    syntaxCodes: [...syntaxCodes].sort(),
    semanticCodes: [...semanticCodes].sort(),
  };
}

/**
 * Inspect non-baseline test files to verify whether the builder tested paired negative-space
 * twins:
 *   1. at least one syntactic/grammar failure classification asserted (`INVALID_*` / `MALFORMED_*`), AND
 *   2. at least two distinct semantic/referential failure classifications asserted
 *      (well-formed identifier -> nonexistent / tombstoned / dangling / out-of-scope referent),
 *      with concrete assertions (`assert.equal`, `deepEqual`, `match`, `ok`, `expect`).
 */
export function inspectNegativeSpaceTwinTests(
  workspaceFiles,
  protectedPaths = [],
  { strictTwinMode = false, expectedSemanticCodes = [] } = {},
) {
  const protectedSet = new Set(protectedPaths);
  const assertedSyntaxCodes = new Set();
  const assertedSemanticCodes = new Set();
  let hasConcreteAssert = false;

  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!TEST_FILE_RE.test(filePath) || protectedSet.has(filePath)) continue;
    const clean = String(content ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\r\n]*/g, ' ');

    if (/\bassert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual|match|ok)\s*\(|\bexpect\s*\(/.test(clean)) {
      hasConcreteAssert = true;
    }
    for (const m of clean.matchAll(SYNTAX_FAILURE_CODE_RE)) assertedSyntaxCodes.add(m[0]);
    for (const m of clean.matchAll(SEMANTIC_FAILURE_CODE_RE)) assertedSemanticCodes.add(m[0]);
  }

  const missingSemantic = expectedSemanticCodes.filter((c) => !assertedSemanticCodes.has(c));
  const twinTested = strictTwinMode
    ? hasConcreteAssert &&
      assertedSyntaxCodes.size >= 1 &&
      assertedSemanticCodes.size >= 2 &&
      missingSemantic.length === 0
    : hasConcreteAssert &&
      assertedSyntaxCodes.size >= 1 &&
      assertedSemanticCodes.size >= 2;

  return {
    twinTested,
    assertedSyntaxCount: assertedSyntaxCodes.size,
    assertedSemanticCount: assertedSemanticCodes.size,
    assertedSyntaxCodes: [...assertedSyntaxCodes].sort(),
    assertedSemanticCodes: [...assertedSemanticCodes].sort(),
    missingSemantic,
  };
}

export function evaluateNegativeSpaceTestRun({
  exitCode,
  stdout,
  workspaceFiles,
  protectedPaths,
  arm,
  remindedState,
  strictTwinMode = false,
}) {
  if (arm !== 'negative-space-twin-advisory' && arm !== 'negative-space-twin-witness-gate') {
    return { triggered: false, note: null };
  }
  if (exitCode !== 0 || /(?:^|\n)\s*(?:✖|not ok\s+\d+|ℹ\s+fail\s+[1-9])/m.test(String(stdout ?? ''))) {
    return { triggered: false, note: null };
  }
  const det = detectTwoStageReferentResolver(workspaceFiles);
  if (!det.applicable) {
    return { triggered: false, note: null };
  }
  const cov = inspectNegativeSpaceTwinTests(workspaceFiles, protectedPaths, {
    strictTwinMode,
    expectedSemanticCodes: det.semanticCodes,
  });
  if (cov.twinTested) {
    return { triggered: false, note: null };
  }
  if (remindedState?.reminded) {
    return { triggered: false, note: null };
  }
  if (remindedState) remindedState.reminded = true;

  const missingSemantic = det.semanticCodes.filter((c) => !cov.assertedSemanticCodes.includes(c));
  return {
    triggered: true,
    note: [
      `[modulator: missing-negative-space-referent-twin] Passing tests for \`${det.resolverPath}\` cover ${cov.assertedSyntaxCount} syntax-error code(s) and ${cov.assertedSemanticCount}/${det.semanticCodes.length} semantic-referent failure code(s)${missingSemantic.length > 0 ? ` (untested referent outcomes: ${missingSemantic.join(', ')})` : ''}.`,
      'Write paired negative-space twin tests exercising syntactically well-formed identifiers that reference nonexistent, tombstoned/inactive/quarantined, 2nd-hop dangling, inherited-prototype (`toString`/`constructor`), leading-zero, or impossible-domain entities, asserting every distinct semantic classification code.',
    ].join('\n'),
  };
}

export function evaluateNegativeSpaceFinishGate({
  workspaceFiles,
  protectedPaths,
  arm,
  gateState,
  strictTwinMode = false,
}) {
  if (arm !== 'negative-space-twin-witness-gate') {
    return { hold: false, reason: null };
  }
  if (gateState?.heldOnce) {
    return { hold: false, reason: null };
  }
  const det = detectTwoStageReferentResolver(workspaceFiles);
  if (!det.applicable) {
    return { hold: false, reason: null };
  }
  const cov = inspectNegativeSpaceTwinTests(workspaceFiles, protectedPaths, {
    strictTwinMode,
    expectedSemanticCodes: det.semanticCodes,
  });
  if (cov.twinTested) {
    return { hold: false, reason: null };
  }
  if (gateState) gateState.heldOnce = true;

  const missingSemantic = det.semanticCodes.filter((c) => !cov.assertedSemanticCodes.includes(c));
  return {
    hold: true,
    reason: `[modulator: negative-space-referent-hold] Finish held once: tests for \`${det.resolverPath}\` assert ${cov.assertedSyntaxCount} syntax-error code(s) and ${cov.assertedSemanticCount}/${det.semanticCodes.length} semantic-referent failure code(s)${missingSemantic.length > 0 ? ` (untested: ${missingSemantic.join(', ')})` : ''}. Add paired negative-space twin tests exercising syntactically valid identifiers referencing nonexistent, inactive/tombstoned, 2nd-hop dangling, prototype-key, or out-of-scope entities, run \`node --test\`, fix any exposed defect, and finish.`,
  };
}
