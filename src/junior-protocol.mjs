// Complexity-gated, scratchDir-isolated Junior-Coder Engineering Protocol.
// Enforces:
//   1. Pre-edit Requirements-to-Test Matrix before production code edits on complex specs
//   2. Compact Plan & Pivot notes (optional)
//   3. Done-Done Certification Gate at build completion
//
// Artifacts are stored strictly under <scratchDir>/junior-protocol/ (outside git checkout).
// Pure Node.js ESM, stdlib-only.

import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { splitIntoTestBlocks } from './test-blocks.mjs';
import { inlineRustTests } from './adapters/lang-decls.mjs';
import {
  exitCodeProves,
  isCurrentDirectoryTool,
  parseShellCommand,
  splitShellCommand,
  withoutToolExtension,
} from './shell-command.mjs';

export const JUNIOR_PROTOCOL_SCHEMA_VERSION = 'pi-modulator-junior-protocol/v1';
export const DEFAULT_MIN_SPEC_CHARS = 4000;
export const DEFAULT_MIN_REQUIREMENTS = 5;
export const DEFAULT_MIN_MATRIX_ROWS = 3;

export function resolveProtocolArtifactPaths(scratchDir) {
  const base = join(resolve(scratchDir), 'junior-protocol');
  return {
    dir: base,
    matrix: join(base, 'requirements-test-matrix.json'),
    plan: join(base, 'plan-and-pivots.json'),
    certification: join(base, 'done-certification.json'),
  };
}

export function computeMinMatrixRows(spec = null, fallback = DEFAULT_MIN_MATRIX_ROWS) {
  const chars = Number(spec?.charCount ?? 0);
  if (!Number.isFinite(chars) || chars <= 0) return fallback;
  return Math.min(8, Math.max(fallback, Math.floor(chars / 4500)));
}

function isExternalOrTraversalPath(filePath) {
  const raw = String(filePath ?? '').trim();
  if (!raw) return false;
  if (/^(?:\/|~\/|[A-Za-z]:[\\/])/.test(raw)) return true;
  return /(?:^|[\\/])\.\.(?:$|[\\/])/.test(raw);
}

/**
 * Activates only when the spec meets both `charCount >= minSpecChars` and
 * `requirementCount >= minRequirements` (unless explicitly forced or disabled).
 */
export function shouldActivateJuniorProtocol(spec = null, opts = {}) {
  if (opts.disabled === true) return false;
  if (opts.force === true) return true;
  if (!spec || typeof spec !== 'object') return false;
  const minChars = Number(opts.minSpecChars ?? DEFAULT_MIN_SPEC_CHARS);
  const minReqs = Number(opts.minRequirements ?? DEFAULT_MIN_REQUIREMENTS);
  const chars = Number(spec.charCount ?? 0);
  const reqs = Number(spec.requirementCount ?? 0);
  const sections = Number(spec.sectionCount ?? 0);
  return chars >= minChars && (reqs >= minReqs || (reqs === 0 && sections >= minReqs));
}

function parseMarkdownMatrix(text) {
  const rows = [];
  let lastRowLine = -1;
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map(c => c.trim());
    if (cells.length < 4) continue;
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) {
      // The line above a separator is the header, whatever its columns are called.
      if (lastRowLine === index - 1) rows.pop();
      continue;
    }
    if (/^(?:id|req(?:uirement)?\s*id)$/i.test(cells[0])) continue;
    const [id, clause, edgeRaw, testRef] = cells;
    if (!id) continue;
    const edges = edgeRaw
      ? edgeRaw.split(/[;,]/).map(s => s.trim()).filter(Boolean)
      : [];
    const cleanedTest = testRef.replace(/^`|`$/g, '').trim();
    const isCommand = /\s/.test(cleanedTest);
    lastRowLine = index;
    rows.push({
      id,
      clause,
      edge_or_fault_cases: edges,
      ...(isCommand ? { verification_command: cleanedTest } : { planned_test_file: cleanedTest }),
    });
  }
  return rows.length > 0 ? { requirements: rows } : null;
}

export function parseArtifactPayload(payload, kind = '') {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return { ok: true, value: payload };
  }
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return { ok: false, error: 'artifact payload is empty' };
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ok: true, value: parsed };
        }
        return { ok: false, error: 'artifact payload JSON must be an object' };
      } catch (err) {
        return { ok: false, error: `artifact payload is not valid JSON: ${err.message}` };
      }
    }
    if (kind === 'matrix') {
      const mdMatrix = parseMarkdownMatrix(trimmed);
      if (mdMatrix) return { ok: true, value: mdMatrix };
    }
    if (kind === 'plan') {
      return { ok: true, value: { notes: trimmed } };
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, value: parsed };
      }
    } catch {
      // fall through
    }
    return { ok: false, error: 'artifact payload must be a JSON object or valid markdown matrix table' };
  }
  return { ok: false, error: 'artifact payload must be a JSON string or object' };
}

function safeReadJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return { _parse_error: true };
  }
}

export function validateRequirementsTestMatrix(doc, { minRows = DEFAULT_MIN_MATRIX_ROWS } = {}) {
  const issues = [];
  if (!doc || typeof doc !== 'object' || doc._parse_error) {
    return { valid: false, issues: ['requirements-test-matrix.json is missing or invalid JSON'], rowCount: 0, requirementIds: [] };
  }
  const rows = Array.isArray(doc.requirements) ? doc.requirements : [];
  if (rows.length < minRows) {
    issues.push(`matrix has ${rows.length} requirement rows (minimum ${minRows} required)`);
  }
  const ids = new Set();
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') {
      issues.push(`row[${i}] is not an object`);
      continue;
    }
    if (typeof row.id !== 'string' || !row.id.trim()) issues.push(`row[${i}] missing string id`);
    else if (ids.has(row.id)) issues.push(`duplicate requirement id: ${row.id}`);
    else ids.add(row.id);

    if (!row.clause || typeof row.clause !== 'string' || row.clause.trim().length < 8) {
      issues.push(`row[${row.id ?? i}] missing concrete spec clause summary (8+ chars)`);
    }
    const hasEdgeCases = Array.isArray(row.edge_or_fault_cases) && row.edge_or_fault_cases.length > 0;
    if (!hasEdgeCases) {
      issues.push(`row[${row.id ?? i}] must list at least one edge/error/fault case`);
    }
    const plannedFile = typeof row.planned_test_file === 'string' ? row.planned_test_file.trim() : '';
    const verifyCmd = typeof row.verification_command === 'string' ? row.verification_command.trim() : '';
    if (!plannedFile && !verifyCmd) {
      issues.push(`row[${row.id ?? i}] missing planned_test_file or verification_command`);
    } else if (plannedFile && isExternalOrTraversalPath(plannedFile)) {
      issues.push(`row[${row.id ?? i}] planned_test_file (${plannedFile}) must be checkout-relative`);
    }
  }
  return { valid: issues.length === 0, issues, rowCount: rows.length, requirementIds: [...ids] };
}

export function validateDoneCertification(doc, matrixValidation) {
  const issues = [];
  if (!doc || typeof doc !== 'object' || doc._parse_error) {
    return { valid: false, issues: ['done-certification.json is missing or invalid JSON'] };
  }
  if (matrixValidation?.valid === false) {
    issues.push('certification requires a valid requirements-test matrix');
  }
  const entries = Array.isArray(doc.verified_requirements) ? doc.verified_requirements : [];
  const byId = new Map();
  for (const e of entries) {
    if (e?.req_id) {
      if (byId.has(e.req_id)) issues.push(`duplicate certification: ${e.req_id}`);
      byId.set(e.req_id, e);
    }
  }
  for (const reqId of matrixValidation?.requirementIds ?? []) {
    const entry = byId.get(reqId);
    if (!entry) {
      issues.push(`requirement ${reqId} from matrix is missing in verified_requirements`);
      continue;
    }
    if (entry.status !== 'verified' || entry.last_run_passed !== true) {
      issues.push(`requirement ${reqId} is not certified verified with last_run_passed=true`);
    }
    if (typeof entry.last_run_command !== 'string' || !entry.last_run_command.trim()) {
      issues.push(`requirement ${reqId} missing last_run_command proof`);
    }
  }
  const selfReview = doc.self_review ?? {};
  for (const flag of ['baseline_tests_intact', 'no_untested_clauses', 'boundary_and_fault_paths_checked']) {
    if (selfReview[flag] !== true) {
      issues.push(`self_review.${flag} must be certified true before completing`);
    }
  }
  return { valid: issues.length === 0, issues };
}

/**
 * Persists a `matrix`, `plan`, or `certification` artifact strictly under `scratchDir/junior-protocol/`.
 */
export function writeProtocolArtifact(scratchDir, kind, payload, { spec = null } = {}) {
  const paths = resolveProtocolArtifactPaths(scratchDir);
  const target = paths[kind];
  if (!target) {
    return { ok: false, path: '', summary: `Unknown artifact kind: ${kind}`, issues: [`Unknown artifact kind: ${kind}`] };
  }

  const parsed = parseArtifactPayload(payload, kind);
  if (!parsed.ok) {
    return { ok: false, path: target, summary: parsed.error, issues: [parsed.error] };
  }
  const data = parsed.value;

  let validation = { valid: true, issues: [] };
  if (kind === 'matrix') {
    validation = validateRequirementsTestMatrix(data, { minRows: computeMinMatrixRows(spec) });
  } else if (kind === 'certification') {
    const existingMatrix = safeReadJson(paths.matrix);
    const matrixCheck = validateRequirementsTestMatrix(existingMatrix, { minRows: computeMinMatrixRows(spec) });
    validation = validateDoneCertification(data, matrixCheck);
  }

  mkdirSync(paths.dir, { recursive: true });
  const enriched = {
    schema_version: JUNIOR_PROTOCOL_SCHEMA_VERSION,
    updated_at: new Date().toISOString(),
    ...data,
  };
  writeFileSync(target, `${JSON.stringify(enriched, null, 2)}\n`, 'utf8');

  if (!validation.valid) {
    return {
      ok: false,
      path: target,
      summary: `Saved ${kind} to ${target} with validation gaps: ${validation.issues.slice(0, 4).join('; ')}`,
      issues: validation.issues,
    };
  }
  const detail = kind === 'matrix'
    ? ` (${validation.rowCount} requirements)`
    : kind === 'certification'
      ? ` (${(data.verified_requirements ?? []).length} verified)`
      : '';
  return {
    ok: true,
    path: target,
    summary: `Recorded valid ${kind} artifact${detail} at ${target}`,
    issues: [],
  };
}

const EXPECTED_PAYLOADS = {
  matrix: '{"requirements":[{"id":"REQ-1","clause":"behavior in 8+ characters","edge_or_fault_cases":["case"],"planned_test_file":"test/x.test.mjs","verification_command":"npm test"}]} (planned_test_file or verification_command may be omitted, not both)',
  certification: '{"verified_requirements":[{"req_id":"REQ-1","status":"verified","last_run_passed":true,"last_run_command":"npm test","verified_cases":[{"case":"edge case from matrix","test_file":"test/x.test.mjs","test_name":"test name in file"}]}],"self_review":{"baseline_tests_intact":true,"no_untested_clauses":true,"boundary_and_fault_paths_checked":true}}',
};
const MAX_REPORTED_ISSUES = 10;
const MAX_TEST_FILE_BYTES = 512 * 1024;

function resolveCheckoutFile(cwd, rawPath) {
  const cleaned = String(rawPath ?? '').trim();
  if (!cleaned || isExternalOrTraversalPath(cleaned)) return null;
  try {
    const root = realpathSync(resolve(cwd));
    const candidate = resolve(root, cleaned);
    if (!existsSync(candidate)) return null;
    const realTarget = realpathSync(candidate);
    const rel = relative(root, realTarget);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    if (!lstatSync(realTarget).isFile()) return null;
    return realTarget;
  } catch {
    return null;
  }
}

function readBoundedFileText(filePath, maxBytes = MAX_TEST_FILE_BYTES) {
  try {
    const stat = lstatSync(filePath);
    if (stat.size <= maxBytes) return readFileSync(filePath, 'utf8');
    const fd = openSync(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(maxBytes);
      const bytesRead = readSync(fd, buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

function testNamePresentInSource(sourceText, rawName) {
  const name = String(rawName ?? '').trim();
  if (!sourceText || name.length < 3) return false;
  if (sourceText.includes(name)) return true;

  // Go subtests (`TestParent/child_case`) or path-like nested test labels.
  if (name.includes('/')) {
    const parts = name.split('/').map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2 && parts[0].length >= 3 &&
        parts.every(p => p.length >= 2 && (sourceText.includes(p) || sourceText.includes(p.replace(/_/g, ' '))))) {
      return true;
    }
  }

  // Parameterized test names (`test_fn[param]`).
  const bracket = /^([^\[\]]{3,})\[([^\[\]]*)\]$/.exec(name);
  if (bracket) {
    const [, base, param] = bracket;
    if (sourceText.includes(base.trim()) && (!param.trim() || sourceText.includes(param.trim()))) {
      return true;
    }
  }

  // Qualified class/module test names (`Suite::case` or `Suite.case`).
  for (const sep of ['::', '.']) {
    if (name.includes(sep)) {
      const parts = name.split(sep).map(p => p.trim()).filter(Boolean);
      if (parts.length >= 2 && parts.every(p => p.length >= 2 && sourceText.includes(p))) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Extract a bounded numbered excerpt around `testName` from `sourceText` so an isolated reviewer
 * can verify semantically whether the cited test actually sets up the certified scenario and
 * asserts the required outcome value rather than merely running without error.
 */
export function extractCertificationTestExcerpt(sourceText, rawName, maxLines = 16) {
  const name = String(rawName ?? '').trim();
  if (!sourceText || name.length < 3) return null;
  const lines = sourceText.split(/\r?\n/);
  const candidates = [name];
  for (const sep of ['/', '::', '.']) {
    if (name.includes(sep)) {
      const leaf = name.split(sep).map((p) => p.trim()).filter(Boolean).at(-1);
      if (leaf && leaf.length >= 3) candidates.push(leaf);
    }
  }
  const bracket = /^([^\[\]]{3,})\[/.exec(name);
  if (bracket) candidates.push(bracket[1].trim());

  let hitIdx = -1;
  for (const needle of candidates) {
    hitIdx = lines.findIndex((ln) => ln.includes(needle));
    if (hitIdx !== -1) break;
  }
  if (hitIdx === -1) return null;

  const startIdx = Math.max(0, hitIdx - 1);
  const endIdx = Math.min(lines.length, startIdx + maxLines);
  const excerpt = lines
    .slice(startIdx, endIdx)
    .map((ln, idx) => `      ${startIdx + idx + 1}: ${ln.slice(0, 180)}`)
    .join('\n');
  return {
    startLine: startIdx + 1,
    endLine: endIdx,
    excerpt,
  };
}

const RE_CONCRETE_TEST_ASSERTION =
  /\b(?:assert[\w.!]*|expect|expect_\w+|require\.\w+|should\b|deepStrictEqual|deepEqual|strictEqual|notEqual|notDeepEqual|throws|rejects|assertEqual|assertNotEqual|assertRaises|assertTrue|assertFalse|assertIn|pytest\.raises|t\.(?:Fatal|Fatalf|Error|Errorf|FailNow)|assert_eq!|assert_ne!|matches!|refute[\w_]*)\b/;

export function countConcreteAssertions(sourceSnippet) {
  if (typeof sourceSnippet !== 'string' || !sourceSnippet.trim()) return 0;
  let count = 0;
  for (const raw of sourceSnippet.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || /^(?:\/\/|#|\/\*|\*|--)/.test(trimmed)) continue;
    if (/^(?:import\b|from\b|export\b|use\b|package\b|(?:const|let|var)\s+[\w{}[\],\s]+\s*=\s*require\s*\()/.test(trimmed)) {
      continue;
    }
    if (RE_CONCRETE_TEST_ASSERTION.test(trimmed)) count += 1;
  }
  return count;
}

/**
 * Analyze per-test certification fan-out (`1 test -> K distinct certified scenarios`)
 * so omnibus smoke tests claiming 6-8 distinct requirements/cases without distinct assertions
 * can be challenged deterministically at certification time and highlighted for semantic review.
 */
const RE_ERROR_ASSERTION =
  /\b(?:throws|rejects|raises|assertThrows|assertRaises|should_panic|expect_err|is_err|Error|err\b|denied|rollback|violation|4\d\d|5\d\d)\b/i;

const RE_ERROR_CLAIM_TEXT =
  /\b(?:throw|throws|reject|rejects|error|fail|fails|rollback|deny|denied|invalid|collision|exceeded|exhausted|violation|refuse|abort|expired|403|404|405|503)\b/i;

export function analyzeCertificationFanOut(certification, cwd = null, { maxExcerptLines = 48, matrixRows = [] } = {}) {
  const verified = Array.isArray(certification?.verified_requirements)
    ? certification.verified_requirements
    : [];
  if (verified.length === 0) {
    return { maxFanOut: 0, groups: [], highFanOut: [], underAsserted: [] };
  }

  const clauseById = new Map();
  for (const row of Array.isArray(matrixRows) ? matrixRows : []) {
    if (typeof row?.id === 'string' && typeof row?.clause === 'string') {
      clauseById.set(row.id.trim(), row.clause.trim());
    }
  }

  const fileCache = new Map();
  const loadTestFile = (relPath) => {
    if (!cwd || typeof relPath !== 'string' || !relPath.trim()) return null;
    const key = relPath.trim();
    if (fileCache.has(key)) return fileCache.get(key);
    const resolved = resolveCheckoutFile(cwd, key);
    const file = resolved ? { resolved, text: readBoundedFileText(resolved) } : null;
    fileCache.set(key, file);
    return file;
  };

  const byTest = new Map();
  for (const entry of verified) {
    const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
    const clause = clauseById.get(reqId) ?? '';
    const cases = Array.isArray(entry?.verified_cases) ? entry.verified_cases : [];
    for (const vc of cases) {
      const kind = vc?.evidence_kind ?? 'permanent_test';
      if (kind !== 'permanent_test') continue;
      const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
      const testFile = typeof vc?.test_file === 'string' ? vc.test_file.trim() : '';
      const testName = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
      if (!reqId || !label || !testFile || !testName) continue;
      const loaded = loadTestFile(testFile);
      const canonicalFile = loaded?.resolved ?? testFile;
      const groupKey = `${canonicalFile}::${testName}`;
      let grp = byTest.get(groupKey);
      if (!grp) {
        const hit = loaded?.text
          ? extractCertificationTestExcerpt(loaded.text, testName, maxExcerptLines)
          : null;
        // Display excerpts can include neighboring tests or clip long setup.
        // Only enforce the assertion threshold on an identifiable test block.
        if (loaded?.text && !loaded.blocks) loaded.blocks = splitIntoTestBlocks(loaded.text, testFile);
        const matches = loaded?.blocks?.filter(block => block.name === testName);
        const rawBody = matches?.length === 1 ? matches[0].body : null;
        grp = {
          testFile,
          canonicalFile,
          testName,
          claims: [],
          claimKeys: new Set(),
          hit,
          assertionCount: rawBody ? countConcreteAssertions(rawBody) : null,
          hasErrorAssertion: rawBody ? RE_ERROR_ASSERTION.test(rawBody) : true,
        };
        byTest.set(groupKey, grp);
      }
      const claimKey = `${reqId}::${normalizeCaseLabel(label)}`;
      if (!grp.claimKeys.has(claimKey)) {
        grp.claimKeys.add(claimKey);
        grp.claims.push({ reqId, clause, caseLabel: label });
      }
    }
  }

  const groups = [...byTest.values()]
    .map(({ claimKeys: _ck, ...rest }) => {
      const claimCount = rest.claims.length;
      const distinctReqs = new Set(rest.claims.map((c) => c.reqId)).size;
      const claimsErrorClause = rest.claims.some((c) => RE_ERROR_CLAIM_TEXT.test(`${c.clause} ${c.caseLabel}`));
      const errorClauseWithoutAssertion = Boolean(rest.hit && claimsErrorClause && !rest.hasErrorAssertion);
      const flags = [];
      if (claimCount >= 3) flags.push(`high_fan_out(${claimCount}_claims)`);
      if (typeof rest.assertionCount === 'number' && rest.assertionCount < distinctReqs) {
        flags.push(`assertion_deficit(${rest.assertionCount}_asserts_for_${distinctReqs}_reqs)`);
      }
      if (errorClauseWithoutAssertion) flags.push('error_clause_without_error_assertion');
      return {
        ...rest,
        claimCount,
        distinctReqs,
        claimsErrorClause,
        errorClauseWithoutAssertion,
        flags,
      };
    })
    .sort((a, b) => b.claimCount - a.claimCount || a.testFile.localeCompare(b.testFile));

  const highFanOut = groups.filter(
    (g) => g.claimCount >= 3 || g.errorClauseWithoutAssertion || (g.distinctReqs >= 2 && typeof g.assertionCount === 'number' && g.assertionCount < g.distinctReqs),
  );
  const underAsserted = groups.filter(
    (g) =>
      g.claimCount >= 4 &&
      typeof g.assertionCount === 'number' &&
      g.assertionCount < Math.max(2, Math.ceil(g.claimCount / 2)),
  );

  return {
    maxFanOut: groups[0]?.claimCount ?? 0,
    groups,
    highFanOut,
    underAsserted,
  };
}

function formatFanOutChallengeLines(fanOut, shownExcerpts) {
  if (!fanOut || !Array.isArray(fanOut.highFanOut) || fanOut.highFanOut.length === 0) return [];
  const out = [
    'High-fan-out omnibus test challenge (line-to-claim proof check: 1) map each claimed requirement/case below to the exact numbered assertion line that would FAIL if that requirement were broken; 2) multi-requirement interaction tests that explicitly assert each claimed outcome are VALID and should pass; 3) flag as blocking ONLY claimed scenarios with no assertion proving the required outcome or error path):',
  ];
  let budget = 2600;
  for (const g of fanOut.highFanOut.slice(0, 4)) {
    const assertNote =
      typeof g.assertionCount === 'number'
        ? `, ${g.assertionCount} assertion line(s) detected`
        : '';
    const flagNote = g.flags?.length ? `, flags=${g.flags.join(',')}` : '';
    const claimList = g.claims
      .slice(0, 10)
      .map((c, idx) => `${idx + 1}) [${c.reqId}] ${JSON.stringify(c.caseLabel)}`)
      .join('; ');
    let entry = `- ${g.testFile} :: ${g.testName} [certifies ${g.claimCount} distinct scenarios${assertNote}${flagNote}]: ${claimList}`;
    const loc = g.hit && `${g.canonicalFile}:L${g.hit.startLine}`;
    if (g.hit && (!shownExcerpts || !shownExcerpts.has(loc)) && budget - g.hit.excerpt.length > 0) {
      if (shownExcerpts && loc) shownExcerpts.add(loc);
      budget -= g.hit.excerpt.length;
      entry += `\n    On-disk omnibus test excerpt (${g.testFile}:L${g.hit.startLine}..L${g.hit.endLine}):\n${g.hit.excerpt}`;
    }
    out.push(entry);
    if (budget <= 0) break;
  }
  return out;
}

/**
 * Format recorded `certification` (`verified_requirements` + `verified_cases`) and optional
 * on-disk test excerpts for isolated review so hollow or single-case tests claiming broader
 * scenarios (e.g. single-prefix tests certifying nested multi-prefix accumulation) are exposed.
 */
export function formatCertificationAuditBlock(certification, matrixRows = [], cwd = null, { fanOutChallenge = true } = {}) {
  const verified = Array.isArray(certification?.verified_requirements)
    ? certification.verified_requirements
    : [];
  if (verified.length === 0) return '';

  const clauseById = new Map();
  for (const row of Array.isArray(matrixRows) ? matrixRows : []) {
    if (typeof row?.id === 'string' && typeof row?.clause === 'string') {
      clauseById.set(row.id.trim(), row.clause.trim());
    }
  }

  const fileCache = new Map();
  const loadTestFile = (relPath) => {
    if (!cwd || typeof relPath !== 'string' || !relPath.trim()) return null;
    const key = relPath.trim();
    if (fileCache.has(key)) return fileCache.get(key);
    const resolved = resolveCheckoutFile(cwd, key);
    const file = resolved ? { resolved, text: readBoundedFileText(resolved) } : null;
    fileCache.set(key, file);
    return file;
  };

  const rows = [];
  const shownExcerpts = new Set();
  const fanOutLines =
    fanOutChallenge && cwd
      ? formatFanOutChallengeLines(analyzeCertificationFanOut(certification, cwd, { matrixRows }), shownExcerpts)
      : [];
  let charBudget = 5500;
  for (const entry of verified.slice(0, 10)) {
    const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
    const cases = Array.isArray(entry?.verified_cases) ? entry.verified_cases : [];
    if (!reqId || cases.length === 0) continue;
    const clause = clauseById.get(reqId);
    const header = `- ${reqId}${clause ? ` (${clause.slice(0, 160)})` : ''}:`;
    const caseBlocks = [];
    for (const vc of cases.slice(0, 3)) {
      const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
      const testFile = typeof vc?.test_file === 'string' ? vc.test_file.trim() : '';
      const testName = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
      if (!label || !testFile || !testName) continue;
      let block = `  * Certified case ${JSON.stringify(label)} -> ${testFile} :: ${testName}`;
      const file = loadTestFile(testFile);
      const hit = file?.text ? extractCertificationTestExcerpt(file.text, testName, 14) : null;
      const location = hit && `${file.resolved}:L${hit.startLine}`;
      if (hit && !shownExcerpts.has(location)) {
        block += `\n    On-disk test excerpt (${testFile}:L${hit.startLine}..L${hit.endLine}):\n${hit.excerpt}`;
      }
      if (charBudget - block.length < 0) break;
      if (hit) shownExcerpts.add(location);
      charBudget -= block.length;
      caseBlocks.push(block);
    }
    if (caseBlocks.length > 0) {
      rows.push(`${header}\n${caseBlocks.join('\n')}`);
    }
    if (charBudget <= 0) break;
  }

  if (rows.length === 0 && fanOutLines.length === 0) return '';
  return [
    ...fanOutLines,
    'The builder submitted these requirement-to-test certification claims (unverified — inspect each cited test body and its production implementation to verify semantically that the test actually sets up the claimed scenario, such as nested/accumulated, compositional, or fault inputs rather than a single flat happy case, and asserts the required outcome value rather than merely executing without error; report any over-claimed test or unimplemented requirement case as blocking):',
    ...rows,
  ].join('\n');
}

function normalizeCaseLabel(text) {
  return String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const RE_NON_TEST_BASENAME =
  /^(?:changelog|changes|history|news|release[-_]?notes|readme|license|copying|notice|authors|contributors|owners|codeowners|security|contributing|makefile|dockerfile|gemfile|procfile|rakefile|justfile)(?:\.|$)/i;
const RE_NON_TEST_EXT =
  /\.(?:md|mdx|rst|txt|adoc|asciidoc|org|json|jsonc|json5|ya?ml|toml|ini|cfg|conf|lock|sum|mod|csv|tsv|html?|css|scss|less|svg|png|jpe?g|gif|webp|ico|pdf|env|properties|d\.[cm]?ts)$/i;

/**
 * Rejects changelogs, documentation, manifests, lockfiles, configuration files, and pure TypeScript
 * `.d.ts` declaration files when cited as an executable `test_file`.
 */
export function isNonTestArtifactFile(rawPath) {
  const cleaned = String(rawPath ?? '').trim().replaceAll('\\', '/');
  if (!cleaned) return false;
  const base = basename(cleaned);
  return RE_NON_TEST_BASENAME.test(base) || RE_NON_TEST_EXT.test(base);
}

const STATIC_ONLY_TOOLS = new Set([
  'tsc',
  'vue-tsc',
  'tsgo',
  'pyright',
  'basedpyright',
  'mypy',
  'flake8',
  'ruff',
  'black',
  'isort',
  'pylint',
  'bandit',
  'eslint',
  'oxlint',
  'prettier',
  'stylelint',
  'gofmt',
  'golangci-lint',
  'staticcheck',
  'javac',
]);

const INSPECTION_ONLY_TOOLS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'echo',
  'printf',
  'pwd',
  'true',
  'which',
  'type',
  'stat',
  'wc',
  'grep',
  'rg',
  'find',
]);

const STATIC_NPM_SCRIPTS =
  /^(?:typecheck|type-check|check-types|types|lint|lint:[A-Za-z0-9:_-]+|format|fmt|check:types)$/i;

function isInsideDir(targetDir, candidatePath) {
  if (!targetDir || !candidatePath) return false;
  const inside = (rel) => rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
  try {
    // A probe may have been removed by review time. Compare both paths
    // lexically before resolving aliases like macOS /var and /private/var.
    if (inside(relative(targetDir, candidatePath))) return true;
    return inside(relative(realpathSync(targetDir), realpathSync(candidatePath)));
  } catch {
    return false;
  }
}

function classifySingleSegment(tokens, segCwd, workbenchDir) {
  const start = tokens.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word));
  if (start < 0) return 'inspection';
  const rawHead = tokens[start];
  if (rawHead === 'cd' || rawHead === 'set') return 'control';
  const localTool = isCurrentDirectoryTool(rawHead, segCwd);
  const normalized = withoutToolExtension(rawHead, segCwd);
  const tool = basename(normalized.replaceAll('\\', '/')).toLowerCase();
  const rest = tokens.slice(start + 1);

  if (!localTool && (tool === 'git' || INSPECTION_ONLY_TOOLS.has(tool))) return 'inspection';
  if (workbenchDir) {
    if (segCwd && isInsideDir(workbenchDir, segCwd)) return 'workbench';
    const hitsWorkbench = [rawHead, ...rest].some((tok) => {
      const clean = tok.replace(/^['"]|['"]$/g, '');
      if (!clean || clean.startsWith('-')) return false;
      if (isAbsolute(clean)) return isInsideDir(workbenchDir, clean);
      return segCwd ? isInsideDir(workbenchDir, resolve(segCwd, clean)) : false;
    });
    if (hitsWorkbench) return 'workbench';
  }

  if (localTool) return 'runtime';

  if (tool === 'node') {
    let idx = 0;
    while (rest[idx] === '--no-warnings') idx += 1;
    if (rest[idx] === '--check' || rest[idx] === '-c') return 'static';
    return 'runtime';
  }

  if (STATIC_ONLY_TOOLS.has(tool)) return 'static';

  if (tool === 'biome') {
    if (!rest[0] || /^(?:check|lint|format|ci)$/i.test(rest[0])) return 'static';
  }

  if (tool === 'npx' || tool === 'bunx') {
    const subIdx = rest.findIndex((t) => !t.startsWith('-'));
    const sub = subIdx >= 0 ? basename(rest[subIdx]).toLowerCase() : '';
    if (STATIC_ONLY_TOOLS.has(sub) || sub === 'biome') return 'static';
  }

  if (tool === 'npm' || tool === 'pnpm' || tool === 'yarn' || tool === 'bun') {
    const sub = rest[0]?.toLowerCase();
    if (sub === 'exec' || sub === 'dlx' || sub === 'x') {
      const target = basename(rest[1] ?? '').toLowerCase();
      if (STATIC_ONLY_TOOLS.has(target)) return 'static';
    }
    const scriptName = sub === 'run' || sub === 'run-script' ? rest[1] : sub;
    if (scriptName && STATIC_NPM_SCRIPTS.test(scriptName)) return 'static';
    if (scriptName && STATIC_ONLY_TOOLS.has(scriptName.toLowerCase())) return 'static';
  }

  if (/^python(?:\d+(?:\.\d+)*)?$/.test(tool)) {
    const mIdx = rest.indexOf('-m');
    if (mIdx >= 0 && /^(?:py_compile|compileall|mypy|flake8|ruff|black|pylint|pyright)$/i.test(rest[mIdx + 1] ?? '')) {
      return 'static';
    }
  }

  if (tool === 'cargo') {
    const sub = rest.find((t) => !t.startsWith('-'))?.toLowerCase();
    if (sub === 'check' || sub === 'clippy' || sub === 'fmt') return 'static';
  }

  if (tool === 'go') {
    const sub = rest.find((t) => !t.startsWith('-'))?.toLowerCase();
    if (sub === 'vet' || sub === 'fmt') return 'static';
  }

  if (tool === 'mix') {
    const sub = rest.find((t) => !t.startsWith('-'))?.toLowerCase();
    if (sub === 'compile' || sub === 'format' || sub === 'credo' || sub === 'dialyzer') return 'static';
  }

  if ((tool === 'gcc' || tool === 'clang' || tool === 'g++' || tool === 'clang++') &&
      rest.some((t) => t === '-fsyntax-only' || t === '-c')) {
    return 'static';
  }

  return 'runtime';
}

/**
 * Classify an observed passing shell command into one of four evidence categories:
 * - `'permanent_test'`: executes at least one runtime test or executable check inside the checkout
 * - `'workbench_probe'`: executes inside or against the out-of-checkout `workbenchDir`
 * - `'static_check'`: executes only static type-checking, syntax checking, linting, or compilation
 * - `'non_verification'`: executes only read-only inspection utilities (`git status`, `echo`, `true`, `ls`)
 */
export function classifyVerificationCommandEvidence(command, { cwd = null, workbenchDir = null } = {}) {
  if (typeof command !== 'string' || !command.trim()) return 'non_verification';
  if (onlyChecksNodeSyntax(command, cwd)) return 'static_check';

  const parsed = parseShellCommand(command, cwd);
  // Unsupported shell lists (including fallback commands) cannot prove a passing run.
  if (!parsed?.segments?.length) return 'non_verification';

  let segCwd = cwd ? resolve(cwd) : null;
  let sawRuntime = false;
  let sawWorkbench = false;
  let sawStatic = false;
  let sawInspection = false;

  for (const seg of parsed.segments) {
    const start = seg.tokens.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word));
    if (start >= 0 && seg.tokens[start] === 'cd' && seg.tokens[start + 1] && segCwd) {
      segCwd = resolve(segCwd, seg.tokens[start + 1]);
      continue;
    }
    if (seg.masked || seg.tokens[start] === '!') continue;
    const kind = classifySingleSegment(seg.tokens, segCwd, workbenchDir);
    if (kind === 'runtime') sawRuntime = true;
    else if (kind === 'workbench') sawWorkbench = true;
    else if (kind === 'static') sawStatic = true;
    else if (kind === 'inspection') sawInspection = true;
  }

  if (sawRuntime) return 'permanent_test';
  if (sawWorkbench) return 'workbench_probe';
  if (sawStatic) return 'static_check';
  if (sawInspection) return 'non_verification';
  return 'non_verification';
}

function normalizeSpecSearchText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[`*_~"'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract canonical obligation units `[{ id, clause, caseLabel, normCase }]` from matrix rows.
 */
export function extractObligationUnits(matrixRows = []) {
  const units = [];
  for (const row of Array.isArray(matrixRows) ? matrixRows : []) {
    const id = typeof row?.id === 'string' ? row.id.trim() : '';
    if (!id) continue;
    const clause = typeof row?.clause === 'string' ? row.clause.trim() : '';
    const cases = Array.isArray(row?.edge_or_fault_cases)
      ? row.edge_or_fault_cases.filter((c) => typeof c === 'string' && c.trim())
      : [];
    for (const c of cases) {
      units.push({
        id,
        clause,
        caseLabel: c.trim(),
        normCase: normalizeCaseLabel(c),
      });
    }
  }
  return units;
}

/**
 * Enforce immutable preservation of initial `v0` verification obligations across subsequent
 * matrix revisions. Requirements may evolve by adding new obligations or 1-to-1 superseding
 * an initial obligation, or excluding one with a concrete `spec_quote` (`not_required_by_spec`),
 * but silent deletion or N-to-1 collapsing of distinct initial obligations is rejected.
 */
export function reconcileMatrixRevision(initialRows = [], revisedDoc = {}, { specText = null } = {}) {
  const initialUnits = extractObligationUnits(initialRows);
  if (initialUnits.length === 0) {
    return { ok: true, issues: [], reconciliations: [], initialUnits: [] };
  }

  const revisedRows = Array.isArray(revisedDoc?.requirements) ? revisedDoc.requirements : [];
  const revisedCaseMap = new Map();
  for (const row of revisedRows) {
    const id = typeof row?.id === 'string' ? row.id.trim() : '';
    if (!id) continue;
    const cases = Array.isArray(row?.edge_or_fault_cases) ? row.edge_or_fault_cases : [];
    for (const c of cases) {
      if (typeof c === 'string' && c.trim()) {
        revisedCaseMap.set(`${id}::${normalizeCaseLabel(c)}`, { id, caseLabel: c.trim() });
      }
    }
  }

  const claimedTargets = new Set();
  const missingUnits = [];
  for (const unit of initialUnits) {
    const key = `${unit.id}::${unit.normCase}`;
    if (revisedCaseMap.has(key)) {
      claimedTargets.add(key);
    } else {
      missingUnits.push(unit);
    }
  }

  if (missingUnits.length === 0) {
    return { ok: true, issues: [], reconciliations: [], initialUnits };
  }

  const rawRecs = Array.isArray(revisedDoc?.reconciled_obligations)
    ? revisedDoc.reconciled_obligations
    : [];
  const issues = [];
  const reconciliations = [];
  const normSpec = typeof specText === 'string' && specText.trim() ? normalizeSpecSearchText(specText) : null;

  for (const unit of missingUnits) {
    const match = rawRecs.find((r) => {
      if (!r || typeof r !== 'object') return false;
      const origId = typeof r.original_id === 'string' ? r.original_id.trim() : '';
      if (origId !== unit.id) return false;
      if (typeof r.original_case === 'string' && r.original_case.trim()) {
        return normalizeCaseLabel(r.original_case) === unit.normCase;
      }
      const sameIdCount = initialUnits.filter((u) => u.id === unit.id).length;
      return sameIdCount === 1;
    });

    if (!match) {
      issues.push(
        `initial obligation ${unit.id} (${JSON.stringify(unit.caseLabel)}) disappeared from the revised matrix without a reconciled_obligations entry`,
      );
      continue;
    }

    const disposition = typeof match.disposition === 'string' ? match.disposition.trim() : '';
    if (disposition === 'superseded_by') {
      const repId = typeof match.replacement_id === 'string' ? match.replacement_id.trim() : '';
      const repCase = typeof match.replacement_case === 'string' ? match.replacement_case.trim() : '';
      const repKey = `${repId}::${normalizeCaseLabel(repCase)}`;
      if (!repId || !repCase || !revisedCaseMap.has(repKey)) {
        issues.push(
          `reconciled_obligations for ${unit.id} (${JSON.stringify(unit.caseLabel)}) cites replacement ${repId || '(missing)'} / ${JSON.stringify(repCase)} which is not present in requirements`,
        );
        continue;
      }
      if (claimedTargets.has(repKey)) {
        issues.push(
          `initial obligation ${unit.id} (${JSON.stringify(unit.caseLabel)}) cannot collapse into ${repId} (${JSON.stringify(repCase)}) because that target already covers another initial obligation; keep separate edge_or_fault_cases entries for distinct behaviors`,
        );
        continue;
      }
      claimedTargets.add(repKey);
      reconciliations.push({
        original_id: unit.id,
        original_case: unit.caseLabel,
        disposition: 'superseded_by',
        replacement_id: repId,
        replacement_case: repCase,
        reason: typeof match.reason === 'string' ? match.reason.trim() : '',
      });
    } else if (disposition === 'not_required_by_spec') {
      const quote = typeof match.spec_quote === 'string' ? match.spec_quote.trim() : '';
      const reason = typeof match.reason === 'string' ? match.reason.trim() : '';
      if (quote.length < 8 || reason.length < 8) {
        issues.push(
          `reconciled_obligations for ${unit.id} (${JSON.stringify(unit.caseLabel)}) with disposition "not_required_by_spec" requires both spec_quote (8+ chars) and reason (8+ chars)`,
        );
        continue;
      }
      if (normSpec && !normSpec.includes(normalizeSpecSearchText(quote))) {
        issues.push(
          `reconciled_obligations for ${unit.id} (${JSON.stringify(unit.caseLabel)}) spec_quote (${JSON.stringify(quote)}) was not found verbatim in the specification`,
        );
        continue;
      }
      reconciliations.push({
        original_id: unit.id,
        original_case: unit.caseLabel,
        disposition: 'not_required_by_spec',
        spec_quote: quote,
        reason,
      });
    } else {
      issues.push(
        `reconciled_obligations for ${unit.id} (${JSON.stringify(unit.caseLabel)}) has invalid disposition ${JSON.stringify(disposition)} (expected "superseded_by" or "not_required_by_spec")`,
      );
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    reconciliations,
    initialUnits,
  };
}

const RE_LIKELY_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:^|\/)test_[^/]+\.[A-Za-z0-9]+$|[._-](?:test|spec|tests)\.[A-Za-z0-9]+$/i;

function extractDeclaredTestLabels(sourceText, maxCount = 12) {
  if (!sourceText) return [];
  const labels = [];
  const patterns = [
    /\b(?:test|it)\s*\(\s*['"`]([^'"`]{3,120})['"`]/g,
    /\bdef\s+(test_[A-Za-z0-9_]+)/g,
    /\bfunc\s+(Test[A-Za-z0-9_]+)\s*\(/g,
    /#\[(?:tokio::)?test\]\s*(?:async\s+)?fn\s+([A-Za-z0-9_]+)/g,
  ];
  for (const re of patterns) {
    for (const m of sourceText.matchAll(re)) {
      if (m[1] && !labels.includes(m[1])) {
        labels.push(m[1]);
        if (labels.length >= maxCount) return labels;
      }
    }
  }
  return labels;
}

const OBLIGATION_STOPWORDS = new Set([
  'test', 'tests', 'testing', 'should', 'must', 'when', 'with', 'without', 'from', 'into',
  'that', 'this', 'these', 'those', 'have', 'does', 'returns', 'return', 'throws', 'throw',
  'error', 'errors', 'valid', 'invalid', 'check', 'checks', 'value', 'values', 'case', 'cases',
  'rule', 'rules', 'file', 'files', 'data', 'object', 'objects', 'function', 'method', 'module',
  'input', 'output', 'result', 'results', 'state', 'after', 'before', 'only', 'also', 'each',
  'every', 'under', 'over', 'across', 'handle', 'handles', 'handling', 'properly', 'correctly',
]);

function tokenizeIdentifierAware(text) {
  const expanded = String(text ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./:\\]+/g, ' ')
    .toLowerCase();
  const raw = expanded.match(/[a-z][a-z0-9]{3,}/g) ?? [];
  return [...new Set(raw.filter((tok) => !OBLIGATION_STOPWORDS.has(tok)))];
}

function corpusMatchesToken(corpusTokens, corpusText, tok) {
  if (corpusTokens.has(tok) || corpusText.includes(tok)) return true;
  if (tok.length >= 6) {
    const stem = tok.slice(0, Math.max(5, tok.length - 2));
    for (const ct of corpusTokens) {
      if (ct.startsWith(stem)) return true;
    }
  }
  return false;
}

function findUncoveredInitialObligations(initialObligations, editedTestFiles) {
  if (!initialObligations.length) return [];
  if (!editedTestFiles.length) return [...initialObligations];

  const fullText = editedTestFiles.map((f) => f.fullText ?? f.preview ?? '').join('\n').toLowerCase();
  const corpusTokens = new Set(tokenizeIdentifierAware(fullText));

  const uncovered = [];
  for (const unit of initialObligations) {
    const caseTokens = tokenizeIdentifierAware(unit.caseLabel);
    const allTokens = tokenizeIdentifierAware(`${unit.caseLabel} ${unit.clause}`);
    const probe = caseTokens.length >= 2 ? caseTokens : allTokens;
    if (probe.length === 0) continue;
    const hits = probe.filter((tok) => corpusMatchesToken(corpusTokens, fullText, tok));
    if (hits.length === 0) {
      uncovered.push(unit);
    }
  }
  return uncovered;
}

/**
 * Deterministically reconstruct verification evidence from observed session execution,
 * separating permanent checkout tests, out-of-checkout workbench probes, and static
 * compile/type/lint checks without requiring manual builder certification JSON.
 */
export function reconstructVerificationLedger({
  initialMatrixRows = [],
  currentMatrixRows = [],
  reconciledObligations = [],
  cwd = null,
  workbenchDir = null,
  passingCommands = [],
  passingCommandsSinceLastEdit = [],
  editedPaths = [],
} = {}) {
  const baseRows = initialMatrixRows.length > 0 ? initialMatrixRows : currentMatrixRows;
  const initialObligations = extractObligationUnits(baseRows);
  const activeObligations = extractObligationUnits(
    currentMatrixRows.length > 0 ? currentMatrixRows : initialMatrixRows,
  );

  const categorizeList = (cmds) => {
    const permanent = [];
    const workbench = [];
    const staticChecks = [];
    for (const cmd of Array.isArray(cmds) ? cmds : []) {
      if (typeof cmd !== 'string' || !cmd.trim()) continue;
      const kind = classifyVerificationCommandEvidence(cmd, { cwd, workbenchDir });
      if (kind === 'permanent_test' && !permanent.includes(cmd)) permanent.push(cmd);
      else if (kind === 'workbench_probe' && !workbench.includes(cmd)) workbench.push(cmd);
      else if (kind === 'static_check' && !staticChecks.includes(cmd)) staticChecks.push(cmd);
    }
    return { permanent, workbench, staticChecks };
  };

  const all = categorizeList(passingCommands);
  const fresh = categorizeList(passingCommandsSinceLastEdit);

  const editedTestFiles = [];
  if (cwd) {
    for (const rawPath of Array.isArray(editedPaths) ? editedPaths : []) {
      const rel = String(rawPath ?? '').trim().replaceAll('\\', '/');
      if (!rel || isNonTestArtifactFile(rel)) continue;
      const inline = !RE_LIKELY_TEST_PATH.test(rel);
      if (inline && !rel.endsWith('.rs')) continue;
      const resolved = resolveCheckoutFile(cwd, rel);
      if (!resolved) continue;
      const text = readBoundedFileText(resolved);
      if (!text) continue;
      if (inline) {
        const tests = inlineRustTests(text);
        if (tests.length) {
          editedTestFiles.push({
            path: rel,
            lineCount: text.split('\n').length,
            declaredTests: tests.slice(0, 32).map(test => test.name),
            preview: '',
            fullText: tests.map(test => test.text).join('\n'),
          });
        }
        continue;
      }
      const declaredTests = extractDeclaredTestLabels(text, 32);
      const lines = text.split(/\r?\n/);
      const lineCount = lines.length;
      const preview = lines
        .slice(0, 80)
        .map((ln, idx) => `      ${idx + 1}: ${ln.slice(0, 180)}`)
        .join('\n');
      editedTestFiles.push({
        path: rel,
        lineCount,
        declaredTests,
        preview,
        fullText: text,
      });
    }
  }

  const uncoveredObligations = findUncoveredInitialObligations(initialObligations, editedTestFiles);
  const hasFreshPermanentTestRun = fresh.permanent.length > 0;
  const onlyStaticOrWorkbenchSinceEdit =
    !hasFreshPermanentTestRun && (fresh.workbench.length > 0 || fresh.staticChecks.length > 0);

  return {
    initialMatrixRows: baseRows,
    initialObligations,
    activeObligations,
    uncoveredObligations,
    reconciledObligations: Array.isArray(reconciledObligations) ? reconciledObligations : [],
    permanentTests: {
      all: all.permanent,
      sinceLastEdit: fresh.permanent,
    },
    workbenchProbes: {
      all: all.workbench,
      sinceLastEdit: fresh.workbench,
    },
    staticChecks: {
      all: all.staticChecks,
      sinceLastEdit: fresh.staticChecks,
    },
    editedTestFiles: editedTestFiles.map(({ fullText: _ft, ...rest }) => rest),
    hasFreshPermanentTestRun,
    onlyStaticOrWorkbenchSinceEdit,
  };
}

// Review can use a different provider. Only forward known test invocations
// and checkout test paths, never arbitrary shell arguments or inline values.
export function auditCommand(command) {
  if (typeof command === 'string' && command.length <= 180 &&
      /^(?:node --test(?: tests?\/[\w./-]+\.[cm]?js)?|npx tsc --noEmit|npm test|npm run typecheck|cargo (?:check|test)|mix (?:compile|test)|go test \.\/\.\.\.)$/.test(command)) {
    return command;
  }
  return '[command omitted]';
}

/**
 * 1-shot pre-finish check for reconstructed verification mode: when initial verification
 * obligations exist and repository files were edited, ensure at least one runtime checkout
 * test command ran and passed since the last edit AND flag any initial `v0` obligations
 * that appear to have zero coverage in authored/modified repository test files.
 */
export function evaluateReconstructedObligationGate(ledger, { hasEditedFile = false } = {}) {
  if (!hasEditedFile || !ledger || ledger.initialObligations.length === 0) {
    return { ok: true, reason: null };
  }
  if (!ledger.hasFreshPermanentTestRun) {
    const ranOnly = [];
    if (ledger.workbenchProbes.sinceLastEdit.length > 0) {
      ranOnly.push(`exploratory workbench probe(s): ${ledger.workbenchProbes.sinceLastEdit.slice(0, 2).map(auditCommand).join('; ')}`);
    }
    if (ledger.staticChecks.sinceLastEdit.length > 0) {
      ranOnly.push(`static check(s): ${ledger.staticChecks.sinceLastEdit.slice(0, 2).map(auditCommand).join('; ')}`);
    }
    const detail = ranOnly.length > 0
      ? `Since your latest repository edit, only ${ranOnly.join(' and ')} ran — neither executes permanent repository tests.`
      : 'No passing repository runtime test command was observed after your latest repository edit.';
    return {
      ok: false,
      reason: `[obligation-verification] ${detail} Before completing, run a passing repository test command covering your initial verification obligations (${ledger.initialObligations.slice(0, 5).map((u) => `${u.id}: ${u.caseLabel}`).join('; ')}).`,
    };
  }
  if (Array.isArray(ledger.uncoveredObligations) && ledger.uncoveredObligations.length > 0) {
    return {
      ok: false,
      reason: `[obligation-verification] No coverage was detected in repository tests found in edited files for these obligations from the first accepted matrix: ${ledger.uncoveredObligations.slice(0, 6).map((u) => `${u.id} (${JSON.stringify(u.caseLabel)})`).join('; ')}. Add permanent repository tests exercising those exact cases, re-run your tests, and call modulator_complete_build again (no manual certification JSON needed).`,
    };
  }
  return { ok: true, reason: null };
}

/**
 * Format the immutable initial `v0` verification obligations alongside categorized execution
 * evidence (`permanent_test`, `workbench_probe`, `static_check`) and on-disk test excerpts
 * for isolated review.
 */
export function formatObligationEvidenceAuditBlock(ledger, { certification = null, cwd = null, fanOutChallenge = true } = {}) {
  if (!ledger) return '';
  const hasObligations = ledger.initialObligations.length > 0;
  const hasCert = Array.isArray(certification?.verified_requirements) && certification.verified_requirements.length > 0;
  if (!hasObligations && !hasCert) return '';

  const sections = [];

  if (hasObligations) {
    const byId = new Map();
    for (const u of ledger.initialObligations) {
      if (!byId.has(u.id)) byId.set(u.id, { clause: u.clause, cases: [] });
      byId.get(u.id).cases.push(u.caseLabel);
    }
    const obLines = [
      'Immutable verification obligations from the first accepted matrix. Verify EVERY obligation below in production code and permanent repository tests, even if a later revision or summary narrowed or grouped them.',
    ];
    for (const [id, info] of byId.entries()) {
      obLines.push(`- ${id}${info.clause ? ` (${info.clause.slice(0, 160)})` : ''}: ${info.cases.map((c) => JSON.stringify(c)).join(', ')}`);
    }
    if (ledger.reconciledObligations.length > 0) {
      obLines.push('Builder-submitted obligation reconciliations (unverified claims — audit against <spec>):');
      for (const r of ledger.reconciledObligations) {
        obLines.push(
          r.disposition === 'superseded_by'
            ? `  * ${r.original_id} (${JSON.stringify(r.original_case)}) -> superseded_by ${r.replacement_id} (${JSON.stringify(r.replacement_case)})`
            : `  * ${r.original_id} (${JSON.stringify(r.original_case)}) -> not_required_by_spec (quote: ${JSON.stringify(r.spec_quote)}; reason: ${r.reason})`,
        );
      }
    }
    sections.push(obLines.join('\n'));
  }

  const evLines = [
    'Observed verification evidence reconstructed by category from session execution:',
    `- Permanent repository runtime test commands (since last edit): ${ledger.permanentTests.sinceLastEdit.length ? ledger.permanentTests.sinceLastEdit.slice(0, 6).map((c) => JSON.stringify(auditCommand(c))).join(', ') : 'NONE'}`,
    `- Exploratory workbench probes (outside repo — NOT permanent regression tests): ${ledger.workbenchProbes.all.length ? ledger.workbenchProbes.all.slice(0, 4).map((c) => JSON.stringify(auditCommand(c))).join(', ') : 'none'}`,
    `- Static / compile / type checks (do NOT prove runtime behavior): ${ledger.staticChecks.all.length ? ledger.staticChecks.all.slice(0, 4).map((c) => JSON.stringify(auditCommand(c))).join(', ') : 'none'}`,
    ...(Array.isArray(ledger.uncoveredObligations) && ledger.uncoveredObligations.length > 0
      ? [
          `- POTENTIALLY UNTESTED INITIAL OBLIGATIONS (zero matching terms detected in tests in edited files — inspect production code and tests carefully!): ${ledger.uncoveredObligations.map((u) => `${u.id}: ${JSON.stringify(u.caseLabel)}`).join(', ')}`,
        ]
      : []),
  ];

  let excerptBudget = 4200;
  if (hasCert && cwd) {
    const shownExcerpts = new Set();
    if (fanOutChallenge) {
      const fanOutLines = formatFanOutChallengeLines(
        analyzeCertificationFanOut(certification, cwd, { matrixRows: ledger.initialMatrixRows }),
        shownExcerpts,
      );
      if (fanOutLines.length > 0) evLines.push(...fanOutLines);
    }
    for (const entry of certification.verified_requirements.slice(0, 8)) {
      const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
      const cases = Array.isArray(entry?.verified_cases) ? entry.verified_cases : [];
      for (const vc of cases.slice(0, 3)) {
        const kind = vc?.evidence_kind ?? 'permanent_test';
        const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
        const testFile = typeof vc?.test_file === 'string' ? vc.test_file.trim() : '';
        const testName = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
        if (!label) continue;
        let line = `  * [${reqId} | ${kind}] ${JSON.stringify(label)}${testFile ? ` -> ${testFile} :: ${testName}` : ''}`;
        if (testFile && testName) {
          const resolved = resolveCheckoutFile(cwd, testFile);
          const src = resolved ? readBoundedFileText(resolved) : null;
          const hit = src ? extractCertificationTestExcerpt(src, testName, 14) : null;
          const location = hit && `${resolved}:L${hit.startLine}`;
          if (hit && !shownExcerpts.has(location) && excerptBudget - hit.excerpt.length > 0) {
            shownExcerpts.add(location);
            excerptBudget -= hit.excerpt.length;
            line += `\n    On-disk test excerpt (${testFile}:L${hit.startLine}..L${hit.endLine}):\n${hit.excerpt}`;
          }
        }
        evLines.push(line);
      }
    }
  } else if (ledger.editedTestFiles.length > 0) {
    evLines.push('- Repository tests found in edited files (presence alone does not prove execution):');
    for (const tf of ledger.editedTestFiles.slice(0, 4)) {
      let block = `  * ${tf.path} (${tf.lineCount} lines; tests: ${tf.declaredTests.map((t) => JSON.stringify(t)).join(', ') || 'none detected'})`;
      if (tf.preview && excerptBudget - tf.preview.length > 0) {
        excerptBudget -= tf.preview.length;
        block += `\n    Preview (${tf.path}:L1..L${Math.min(80, tf.lineCount)}):\n${tf.preview}`;
      }
      evLines.push(block);
    }
  }

  sections.push(evLines.join('\n'));
  return sections.join('\n\n');
}

function onlyChecksNodeSyntax(command, cwd) {
  const segments = parseShellCommand(command, cwd)?.segments;
  if (!segments) return false;
  let checked = false;
  for (const { tokens, expands, dynamicPath, filters, masked } of segments) {
    if (expands || dynamicPath || filters.length || masked) return false;
    let i = tokens.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
    if (tokens[i] === 'cd') continue;
    if (!/(?:^|[/\\])node$/.test(tokens[i]) || isCurrentDirectoryTool(tokens[i], cwd)) return false;
    // Stop at unknown options or a script. A later --check may be an argument.
    i++;
    while (tokens[i] === '--no-warnings') i++;
    if (tokens[i] !== '--check' && tokens[i] !== '-c') return false;
    checked = true;
  }
  return checked;
}

// Only infer exclusions for one static invocation. Unknown flags can consume
// the next word or change the arguments forwarded to the test binary.
function goTestSelection(command, cwd, observedCommands) {
  if (typeof command !== 'string' || !command.includes('go')) return null;
  const segments = parseShellCommand(command, cwd)?.segments;
  if (segments?.length !== 1) return null;
  const [{ tokens, expands, dynamicPath, filters, masked }] = segments;
  if (expands || dynamicPath || filters.length || masked) return null;
  const start = tokens.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
  if (tokens[start] !== 'go' || tokens[start + 1] !== 'test') return null;
  const packages = [];
  let filter;
  for (let i = start + 2; i < tokens.length; i++) {
    const arg = tokens[i];
    if (!arg.startsWith('-')) {
      packages.push(arg);
      continue;
    }
    if (/^-(?:race|v|json|short|failfast)$/.test(arg)) continue;
    if (/^-(?:count|timeout|mod|tags|p|parallel|vet)(?:=|$)/.test(arg)) {
      if (!arg.includes('=')) i++;
      continue;
    }
    if (filter !== undefined || !/^-run(?:=|$)/.test(arg)) return null;
    filter = arg === '-run' ? tokens[++i] : arg.slice(5);
  }
  const parts = filter?.split('/');
  const run = parts?.every(part => /^\^?[\w-]+\$?$/.test(part) || part === '^$') ? parts : null;
  // Import paths, file lists and other patterns need Go's own resolution.
  const local = packages.length > 0 && packages.every(p => /^\.(?:\/[\w-]+)*(?:\/\.\.\.)?\/?$/.test(p));
  // A cited segment can follow a directory change, e.g. cd app && go test .
  // Its -run filter still applies, but the checkout root may not be its cwd.
  const afterPrefix = local && Array.isArray(observedCommands) &&
    commandMatchesObserved(command, observedCommands, { fromSegment: 1 });
  return { run, packages: local && !afterPrefix ? packages : null };
}

function goPackagesExclude(packages, cwd, testFile) {
  if (!packages) return false;
  try {
    const testDir = realpathSync(dirname(resolve(cwd, testFile)));
    return packages.every(pattern => {
      const base = pattern.replace(/\/\.\.\.\/?$/, '');
      const dir = realpathSync(resolve(cwd, base));
      const rel = relative(dir, testDir);
      if (!rel) return false;
      // A plain package selects only its own directory. A trailing /... includes descendants.
      if (base === pattern) return true;
      return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep);
    });
  } catch {
    return false;
  }
}

function goRunExcludes(parts, name) {
  if (!parts || !/^Test(?:[A-Z0-9_]\w*)?(?:\/[\w-]+)*$/.test(name)) return false;
  // Go runs parents to discover matching subtests. Compare only shared levels.
  const levels = name.split('/');
  return parts.some((part, i) => {
    if (i >= levels.length) return false;
    const literal = part.replace(/^\^|\$$/g, '');
    if (part.startsWith('^')) return part.endsWith('$') ? levels[i] !== literal : !levels[i].startsWith(literal);
    return part.endsWith('$') ? !levels[i].endsWith(literal) : !levels[i].includes(literal);
  });
}

function stripLeadingEnvAssignments(segment) {
  return segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)+/, '').trim();
}

function commandMatchesObserved(claimedCmd, observedCommands, { fromSegment = 0, cwd, workbenchDir } = {}) {
  const claimed = stripLeadingEnvAssignments(claimedCmd.trim());
  if (!claimed) return false;
  for (const observed of observedCommands) {
    if (typeof observed !== 'string') continue;
    // The final status covers the last && chain. Earlier lists can fail,
    // and a fallback or pipeline can skip a check or hide its failure.
    const command = observed.trim();
    const list = splitShellCommand(command);
    if (!list || list.nested || list.commands.some(({ operator }) => ['||', '|', '&'].includes(operator))) continue;
    const lastChain = list.commands.findLastIndex(({ operator }) => operator === ';' || operator === '\n') + 1;
    const start = Math.max(fromSegment, lastChain);
    const whole = start === 0 && stripLeadingEnvAssignments(command) === claimed;
    if (!whole && !list.commands.slice(start).some(({ text }) => stripLeadingEnvAssignments(text) === claimed)) continue;
    // A successful exit or exec can also stop the list before the check.
    if (!exitCodeProves(command, command)) continue;
    if (whole || !workbenchDir || !cwd) return true;
    // A bare segment must retain its evidence category when quoted without
    // preceding directory changes. Otherwise require the complete command.
    const kind = classifyVerificationCommandEvidence(claimed, { cwd, workbenchDir });
    let dir = cwd;
    for (const [i, { text }] of list.commands.entries()) {
      if (i >= start && stripLeadingEnvAssignments(text) === claimed &&
          classifyVerificationCommandEvidence(text, { cwd: dir, workbenchDir }) === kind) return true;
      const tokens = parseShellCommand(text, dir)?.segments[0]?.tokens;
      if (tokens?.[0] === 'cd' && tokens[1]) dir = resolve(dir, tokens[1]);
    }
  }
  return false;
}

/**
 * Checks a `matrix` or `certification` payload for the v2 engine without writing anything.
 * The caller decides what to store. v2 differs from `writeProtocolArtifact` in these ways:
 *   - a matrix needs one row, because v1's size-based minimum rejects a complete matrix for a small spec;
 *   - the matrix is optional, so a certification is checked against its own entries plus
 *     `matrixIds`/`matrixRows`, the requirements of the matrix recorded for this build, if any;
 *   - one surrounding markdown code fence is removed;
 *   - normalize single edge cases, `edge_case_tests` aliases, and passing status aliases before storage;
 *   - when `cwd` and `matrixRows` are supplied, verify each matrix edge case maps to a real test file
 *     and test name on disk; when `observedPassingCommands` is supplied, verify `last_run_command`
 *     matches an observed passing command in this session. Reject Node syntax checks as proof
 *     of named tests and named Go cases excluded by local packages or a literal -run selector.
 */
export function checkProtocolArtifact(
  kind,
  payload,
  {
    matrixIds = [],
    matrixRows = [],
    initialMatrixRows = [],
    specText = null,
    cwd = null,
    workbenchDir = null,
    observedPassingCommands = null,
    observedPassingCommandsSinceLastEdit = null,
    hasEditedFile = false,
    enforceImmutableObligations = true,
    enforceTypedEvidence = true,
    enforceFanOutChallenge = false,
    modifiedHeadTestFiles = null,
  } = {},
) {
  const fenced = /^```[^\n]*\n([\s\S]*)\n[ \t]*```$/.exec(payload.trim());
  const parsed = parseArtifactPayload(fenced ? fenced[1] : payload, kind);
  let issues = [];
  let requirementIds = [];
  let reconciliations = [];
  let baselineTestReconciliations = [];
  if (!parsed.ok) {
    issues = [parsed.error];
  } else if (kind === 'matrix') {
    const rows = Array.isArray(parsed.value.requirements) ? parsed.value.requirements : [];
    for (const row of rows) {
      if (typeof row?.edge_or_fault_cases === 'string') row.edge_or_fault_cases = [row.edge_or_fault_cases];
    }
    ({ issues, requirementIds } = validateRequirementsTestMatrix(parsed.value, { minRows: 1 }));
    rows.forEach((row, i) => {
      const cases = row?.edge_or_fault_cases;
      if (Array.isArray(cases) && cases.some(c => typeof c !== 'string' || !c.trim())) {
        issues.push(`row[${i}] edge_or_fault_cases must contain non-empty strings`);
      }
    });
    if (issues.length === 0 && enforceImmutableObligations && Array.isArray(initialMatrixRows) && initialMatrixRows.length > 0) {
      const rec = reconcileMatrixRevision(initialMatrixRows, parsed.value, { specText });
      if (!rec.ok) issues.push(...rec.issues);
      reconciliations = rec.reconciliations;
    }
  } else {
    const entries = Array.isArray(parsed.value.verified_requirements) ? parsed.value.verified_requirements : [];
    if (entries.length === 0) issues.push('verified_requirements must list at least one requirement');
    entries.forEach((entry, i) => {
      if (typeof entry?.req_id !== 'string' || !entry.req_id.trim()) {
        issues.push(`verified_requirements[${i}] missing req_id (expected a non-empty string)`);
      }
      if (entry?.status === 'pass' || entry?.status === 'passed') entry.status = 'verified';
      if (entry && !Array.isArray(entry.verified_cases) && Array.isArray(entry.edge_case_tests)) {
        entry.verified_cases = entry.edge_case_tests;
      }
    });
    const rowsById = new Map();
    for (const row of Array.isArray(matrixRows) ? matrixRows : []) {
      if (typeof row?.id === 'string' && row.id.trim()) rowsById.set(row.id.trim(), row);
    }
    const allMatrixIds = [...new Set([...matrixIds, ...rowsById.keys()])];
    requirementIds = [...new Set([...allMatrixIds, ...entries.map(entry => entry?.req_id).filter(id => typeof id === 'string' && id.trim())])];
    issues.push(...validateDoneCertification(parsed.value, { requirementIds }).issues);

    // Deterministic $0-LLM verification of `self_review.baseline_tests_intact` against modified HEAD test expectations.
    if (Array.isArray(modifiedHeadTestFiles) && modifiedHeadTestFiles.length > 0) {
      const rawBaseRecs = Array.isArray(parsed.value.baseline_test_reconciliations)
        ? parsed.value.baseline_test_reconciliations
        : [];
      for (const modTest of modifiedHeadTestFiles) {
        const cleanPath = String(modTest?.path ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
        if (!cleanPath) continue;
        const rec = rawBaseRecs.find(
          (r) =>
            r &&
            typeof r === 'object' &&
            typeof r.test_file === 'string' &&
            r.test_file.trim().replaceAll('\\', '/').replace(/^\.\//, '') === cleanPath,
        );
        if (!rec) {
          const sample = modTest?.removedExpectations?.[0]
            ? ` (removed: ${JSON.stringify(String(modTest.removedExpectations[0]).slice(0, 100))})`
            : '';
          issues.push(
            `self_review.baseline_tests_intact cannot be certified true while pre-existing HEAD test expectations in ${cleanPath}${sample} were modified or deleted; restore the original HEAD test expectations and fix the production code, or provide baseline_test_reconciliations: [{ "test_file": ${JSON.stringify(cleanPath)}, "spec_quote": "...", "reason": "..." }] quoting the specification clause that explicitly changed that existing behavior`,
          );
          continue;
        }
        const quote = typeof rec.spec_quote === 'string' ? rec.spec_quote.trim() : '';
        const reason = typeof rec.reason === 'string' ? rec.reason.trim() : '';
        if (quote.length < 8 || reason.length < 8) {
          issues.push(
            `baseline_test_reconciliations for ${cleanPath} requires both spec_quote (8+ chars) and reason (8+ chars)`,
          );
          continue;
        }
        if (typeof specText !== 'string' || !/[\p{L}\p{N}]/u.test(quote) || !specText.includes(quote)) {
          issues.push(
            `baseline_test_reconciliations for ${cleanPath} spec_quote (${JSON.stringify(quote)}) was not found verbatim in the specification`,
          );
          continue;
        }
        baselineTestReconciliations.push({
          test_file: cleanPath,
          diffDigest: modTest.diffDigest,
          spec_quote: quote,
          reason,
        });
      }
    }

    // Deterministic $0-LLM verification of executed passing commands.
    if (Array.isArray(observedPassingCommands)) {
      let anyRanAfterLastEdit = false;
      const context = enforceTypedEvidence ? { cwd, workbenchDir } : {};
      for (const entry of entries) {
        if (!entry?.req_id || typeof entry.last_run_command !== 'string' || !entry.last_run_command.trim()) continue;
        if (!commandMatchesObserved(entry.last_run_command, observedPassingCommands, context)) {
          issues.push(
            `requirement ${entry.req_id} last_run_command (${JSON.stringify(auditCommand(entry.last_run_command))}) does not match any passing command executed in this session`,
          );
        } else if (
          Array.isArray(observedPassingCommandsSinceLastEdit) &&
          commandMatchesObserved(entry.last_run_command, observedPassingCommandsSinceLastEdit, context)
        ) {
          anyRanAfterLastEdit = true;
        }
      }
      if (hasEditedFile && Array.isArray(observedPassingCommandsSinceLastEdit) && entries.length > 0 && !anyRanAfterLastEdit) {
        issues.push('none of the certified last_run_command entries ran and passed after the last file edit');
      }
    }

    // Deterministic $0-LLM on-disk verification of edge-case-to-test evidence.
    if (typeof cwd === 'string' && cwd.trim()) {
      const fileCache = new Map();
      const loadFile = (relPath) => {
        const key = String(relPath ?? '').trim();
        if (fileCache.has(key)) return fileCache.get(key);
        const resolved = resolveCheckoutFile(cwd, key);
        const text = resolved ? readBoundedFileText(resolved) : null;
        fileCache.set(key, text);
        return text;
      };

      const entryById = new Map();
      for (const entry of entries) {
        if (typeof entry?.req_id === 'string' && entry.req_id.trim()) {
          entryById.set(entry.req_id.trim(), entry);
        }
      }

      const validateCasesForEntry = (entry, requiredEdges) => {
        const claimed = Array.isArray(entry.verified_cases) ? entry.verified_cases : [];
        if (requiredEdges.length > 0 && claimed.length === 0) {
          issues.push(
            `requirement ${entry.req_id} must list verified_cases mapping each matrix edge_or_fault_cases entry to { case, test_file, test_name }`,
          );
          return;
        }
        if (claimed.length && onlyChecksNodeSyntax(entry.last_run_command, cwd) &&
            (!enforceTypedEvidence || !claimed.every(vc => typeof vc?.evidence_kind === 'string' && vc.evidence_kind.trim() === 'static_check'))) {
          issues.push(`requirement ${entry.req_id} last_run_command only performs a syntax check and cannot run the named tests`);
          return;
        }
        const cmdEvidenceKind = enforceTypedEvidence
          ? classifyVerificationCommandEvidence(entry.last_run_command, { cwd, workbenchDir })
          : 'permanent_test';
        const validCases = new Set();
        const selection = goTestSelection(entry.last_run_command, cwd, observedPassingCommands);
        for (let j = 0; j < claimed.length; j += 1) {
          const vc = claimed[j];
          const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
          const evidenceKind =
            enforceTypedEvidence && typeof vc?.evidence_kind === 'string' && vc.evidence_kind.trim()
              ? vc.evidence_kind.trim()
              : 'permanent_test';
          const testFile = typeof vc?.test_file === 'string' ? vc.test_file.trim() : '';
          const testName = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
          if (!label) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] missing non-empty case`);
            continue;
          }
          if (!['permanent_test', 'workbench_probe', 'static_check'].includes(evidenceKind)) {
            issues.push(
              `requirement ${entry.req_id} verified_cases[${j}] invalid evidence_kind ${JSON.stringify(evidenceKind)} (expected "permanent_test", "workbench_probe", or "static_check")`,
            );
            continue;
          }
          if (evidenceKind === 'workbench_probe') {
            const gapReason = typeof vc?.permanent_test_gap_reason === 'string' ? vc.permanent_test_gap_reason.trim() : '';
            if (cmdEvidenceKind !== 'workbench_probe') {
              issues.push(
                `requirement ${entry.req_id} verified_cases[${j}] declares evidence_kind "workbench_probe" but last_run_command (${JSON.stringify(auditCommand(entry.last_run_command))}) did not execute in the workbench`,
              );
              continue;
            }
            if (gapReason.length < 8) {
              issues.push(
                `requirement ${entry.req_id} verified_cases[${j}] workbench_probe requires permanent_test_gap_reason (8+ chars) explaining why a permanent repository test cannot cover this case`,
              );
              continue;
            }
            validCases.add(normalizeCaseLabel(label));
            continue;
          }
          if (evidenceKind === 'static_check') {
            if (cmdEvidenceKind !== 'static_check') {
              issues.push(`requirement ${entry.req_id} verified_cases[${j}] static_check requires a matching static command`);
              continue;
            }
            const staticReason = typeof vc?.static_only_reason === 'string' ? vc.static_only_reason.trim() : '';
            if (staticReason.length < 8) {
              issues.push(
                `requirement ${entry.req_id} verified_cases[${j}] static_check requires static_only_reason (8+ chars) explaining why this obligation has no runtime execution path`,
              );
              continue;
            }
            validCases.add(normalizeCaseLabel(label));
            continue;
          }
          // Default `permanent_test` validation: must execute a runtime test on an executable checkout test file.
          if (enforceTypedEvidence && cmdEvidenceKind === 'static_check') {
            issues.push(
              `requirement ${entry.req_id} last_run_command (${JSON.stringify(auditCommand(entry.last_run_command))}) only performs static type, lint, or compile checking and cannot prove runtime behavior for named test cases`,
            );
            continue;
          }
          if (enforceTypedEvidence && cmdEvidenceKind === 'non_verification') {
            issues.push(
              `requirement ${entry.req_id} last_run_command (${JSON.stringify(auditCommand(entry.last_run_command))}) does not establish a passing test run. Cite a direct command whose exit status proves success`,
            );
            continue;
          }
          if (enforceTypedEvidence && cmdEvidenceKind === 'workbench_probe') {
            issues.push(
              `requirement ${entry.req_id} last_run_command (${JSON.stringify(auditCommand(entry.last_run_command))}) ran only in the ephemeral workbench; promote the check into a permanent repository test file (or declare evidence_kind: "workbench_probe" with permanent_test_gap_reason)`,
            );
            continue;
          }
          let ok = true;
          if (!testFile) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] missing checkout-relative test_file`);
            ok = false;
          } else if (enforceTypedEvidence && isNonTestArtifactFile(testFile)) {
            issues.push(
              `requirement ${entry.req_id} verified_cases[${j}] test_file (${testFile}) is a documentation, changelog, configuration, or declaration file rather than an executable test file`,
            );
            ok = false;
          }
          if (testName.length < 3) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] missing test_name (3+ characters)`);
            ok = false;
          }
          if (!ok) continue;
          const fileText = loadFile(testFile);
          if (fileText === null) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] test_file (${testFile}) does not exist inside the checkout`);
            continue;
          }
          if (!testNamePresentInSource(fileText, testName)) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] test_name (${JSON.stringify(testName)}) was not found in ${testFile}`);
            continue;
          }
          if (testFile.endsWith('_test.go') && goPackagesExclude(selection?.packages, cwd, testFile)) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] last_run_command package selection excludes ${testFile}. Cite a passing command that includes its package`);
            continue;
          }
          if (testFile.endsWith('_test.go') && goRunExcludes(selection?.run, testName)) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] last_run_command -run filter (${selection.run.join('/')}) excludes ${testName}`);
            continue;
          }
          validCases.add(normalizeCaseLabel(label));
        }
        for (const edgeCase of requiredEdges) {
          if (!validCases.has(normalizeCaseLabel(edgeCase))) {
            issues.push(`requirement ${entry.req_id} edge case ${JSON.stringify(edgeCase)} has no verified test in verified_cases`);
          }
        }
      };

      for (const [reqId, entry] of entryById) {
        const row = rowsById.get(reqId);
        const requiredEdges = Array.isArray(row?.edge_or_fault_cases)
          ? row.edge_or_fault_cases.filter(c => typeof c === 'string' && c.trim())
          : [];
        if (requiredEdges.length > 0 || Array.isArray(entry.verified_cases)) {
          validateCasesForEntry(entry, requiredEdges);
        }
      }

      if (issues.length === 0 && cwd && enforceFanOutChallenge) {
        const fanOut = analyzeCertificationFanOut(parsed.value, cwd);
        for (const under of fanOut.underAsserted) {
          issues.push(
            `omnibus test ${under.testFile} :: ${under.testName} is cited to certify ${under.claimCount} distinct scenarios, but only ${under.assertionCount} concrete assertion line(s) were detected in its body; add explicit assertions or separate test cases establishing each claimed outcome`,
          );
        }
      }
    }
  }
  if (issues.length === 0) {
    return {
      ok: true,
      value: parsed.value,
      requirementIds,
      issues,
      ...(reconciliations.length > 0 ? { reconciliations } : {}),
      ...(baselineTestReconciliations.length > 0 ? { baselineTestReconciliations } : {}),
    };
  }

  const hidden = issues.length - MAX_REPORTED_ISSUES;
  const listed = issues.slice(0, MAX_REPORTED_ISSUES).join('; ') + (hidden > 0 ? `; and ${hidden} more` : '');
  const advice = kind === 'certification'
    ? enforceImmutableObligations
      ? ' Certify only what a passing runtime test verified; add and run a permanent checkout test covering the missing case rather than dropping initial obligations.'
      : ' Certify only what a passing run verified. Submit a new matrix first if the recorded one no longer matches the task.'
    : '';
  return {
    ok: false,
    issues,
    summary: `The ${kind} was not recorded: ${listed}.${advice} Expected payload: ${EXPECTED_PAYLOADS[kind]}`,
  };
}

/**
 * Pre-edit gate: blocks the first production code edit on a complex spec until a valid
 * Requirements-to-Test Matrix has been recorded via `modulator_artifact({ kind: 'matrix', ... })`.
 */
export function evaluatePreEditGate({
  scratchDir,
  spec = null,
  isProdEdit = true,
  state = { preEditRefusals: 0 },
  opts = {},
} = {}) {
  if (!isProdEdit || !shouldActivateJuniorProtocol(spec, opts)) {
    return { ok: true, bypassed: true, reason: 'not_applicable' };
  }
  const maxRefusals = Number(opts.maxRefusals ?? 1);
  if ((state.preEditRefusals ?? 0) >= maxRefusals) {
    return { ok: true, bypassed: true, reason: 'max_refusals_reached' };
  }
  const paths = resolveProtocolArtifactPaths(scratchDir);
  const matrixDoc = safeReadJson(paths.matrix);
  const validation = validateRequirementsTestMatrix(matrixDoc, {
    minRows: opts.minRows ?? computeMinMatrixRows(spec),
  });
  if (validation.valid) {
    return { ok: true, bypassed: false, rowCount: validation.rowCount };
  }
  state.preEditRefusals = (state.preEditRefusals ?? 0) + 1;
  return {
    ok: false,
    reason: 'missing_or_incomplete_requirements_test_matrix',
    issues: validation.issues,
    artifactPath: paths.matrix,
    nudge:
      `[junior-protocol pre-edit gate] Before editing production files on this complex spec (${spec.charCount} chars, ${spec.requirementCount} requirements), record your Requirements-to-Test Matrix via modulator_artifact({ kind: "matrix", payload: ... }). `
      + `Include at least ${opts.minRows ?? computeMinMatrixRows(spec)} rows with { id, clause, edge_or_fault_cases, planned_test_file }. `
      + `Current gaps: ${validation.issues.slice(0, 4).join('; ')}.`,
  };
}

/**
 * Done-Done Certification Gate at build completion.
 */
export function evaluateDoneDoneGate({
  scratchDir,
  spec = null,
  testFilesTouched = [],
  testCommandsRunAfterLastEdit = 0,
  opts = {},
} = {}) {
  if (!shouldActivateJuniorProtocol(spec, opts)) {
    return { ok: true, bypassed: true, reason: 'not_applicable' };
  }
  const paths = resolveProtocolArtifactPaths(scratchDir);
  const matrixDoc = safeReadJson(paths.matrix);
  const matrixCheck = validateRequirementsTestMatrix(matrixDoc, {
    minRows: opts.minRows ?? computeMinMatrixRows(spec),
  });
  const certDoc = safeReadJson(paths.certification);
  const certCheck = validateDoneCertification(certDoc, matrixCheck);

  const issues = [...matrixCheck.issues, ...certCheck.issues];
  if (opts.requireNewTestFile !== false && (!Array.isArray(testFilesTouched) || testFilesTouched.length === 0)) {
    issues.push('no test file was authored or updated for the changed requirements');
  }
  if (Number(testCommandsRunAfterLastEdit ?? 0) < 1) {
    issues.push('no passing test command was executed after the final production edit');
  }

  if (issues.length === 0) {
    return { ok: true, bypassed: false, certifiedRows: matrixCheck.rowCount };
  }
  return {
    ok: false,
    reason: 'done_done_certification_incomplete',
    issues,
    nudge:
      `[junior-protocol done-done gate] Before completing this complex build, certify every requirement is done-done: ${issues.slice(0, 5).join('; ')}. `
      + `Record proof via modulator_artifact({ kind: "certification", payload: ... }) and run your tests after the final edit.`,
  };
}
