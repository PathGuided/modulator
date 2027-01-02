// Complexity-gated, scratchDir-isolated Junior-Coder Engineering Protocol.
// Enforces:
//   1. Pre-edit Requirements-to-Test Matrix before production code edits on complex specs
//   2. Compact Plan & Pivot notes (optional)
//   3. Done-Done Certification Gate at build completion
//
// Artifacts are stored strictly under <scratchDir>/junior-protocol/ (outside git checkout).
// Pure Node.js ESM, stdlib-only.

import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { splitIntoTestBlocks } from './test-blocks.mjs';
import { inlineRustTests } from './adapters/lang-decls.mjs';
import { resolveNpmScriptTestCommand } from './adapters/pi/discovered-path-radar.mjs';
import { classifyVerifiedTestsFromCommand, testDirectoryAfterChange } from './adapters/pi/rothermel-verify.mjs';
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

const HIGH_SIGNAL_SPEC_PATTERNS = [
  { id: 'concurrent_isolation', label: 'concurrent / ASGI request isolation', re: /\b(?:concurrent(?:ly)?|concurrency|asgi)\b[\s\S]{0,120}\b(?:isolat\w*|independent|per-request|contextvar)\b|\b(?:isolat\w*)\b[\s\S]{0,100}\b(?:concurrent\w*|asgi|requests?)\b/i, checkTerms: ['concurrent', 'concurrency', 'isolation', 'isolated', 'parallel', 'contextvar'] },
  { id: 'public_reexport', label: 'public API / package-root re-export', re: /\b(?:public(?:ly)?\s+(?:re-?export\w*|export\w*|expos\w*|api)|pub\s+use\b|re-?export\w*\s+from)\b/i, checkTerms: ['export', 'exported', 'reexport', 'public', 'import'] },
  { id: 'savepoint_rollback', label: 'nested transaction / savepoint rollback', re: /\b(?:savepoint|nested\s+(?:transaction|atomic|flush))\b[\s\S]{0,120}\b(?:rollback|revert|restore)\b/i, checkTerms: ['savepoint', 'rollback', 'nested', 'atomic'] },
  { id: 'generated_consumer_files', label: 'consumer-visible generated artifact filenames/contents', re: /\b(?:generat(?:ed|or)\s+(?:file\w*|filename\w*|target\w*|cmake\w*)|emitted\s+file\w*)\b/i, checkTerms: ['generated', 'filename', 'generator', 'emitted', 'cmake'] },
];

export function computeCertificationRetractionAudit({
  rejectedDrafts = [],
  acceptedCertification = null,
  matrixRows = [],
  specText = null,
} = {}) {
  const acceptedEntries = Array.isArray(acceptedCertification?.verified_requirements)
    ? acceptedCertification.verified_requirements
    : [];
  const acceptedCases = [];
  const acceptedNormSet = new Set();
  const acceptedTestPairs = new Set();

  for (const entry of acceptedEntries) {
    const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
    for (const vc of Array.isArray(entry?.verified_cases) ? entry.verified_cases : []) {
      const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
      const tf = typeof vc?.test_file === 'string' ? vc.test_file.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
      const tn = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
      if (label) {
        const norm = normalizeCaseLabel(label);
        acceptedNormSet.add(norm);
        acceptedCases.push({ reqId, label, norm, tokens: tokenizeIdentifierAware(label), tf, tn });
      }
      if (tf && tn) acceptedTestPairs.add(`${tf}::${tn}`);
    }
  }
  const useMatrix = acceptedCases.length === 0;
  for (const row of useMatrix && Array.isArray(matrixRows) ? matrixRows : []) {
    const reqId = typeof row?.id === 'string' ? row.id.trim() : '';
    for (const ec of Array.isArray(row?.edge_or_fault_cases) ? row.edge_or_fault_cases : []) {
      if (typeof ec === 'string' && ec.trim()) {
        const label = ec.trim();
        acceptedCases.push({ reqId, label, norm: normalizeCaseLabel(label), tokens: tokenizeIdentifierAware(label), tf: '', tn: '' });
      }
    }
  }

  const retractedMap = new Map();
  if (acceptedEntries.length > 0 && Array.isArray(rejectedDrafts) && rejectedDrafts.length > 0) {
    for (const draft of rejectedDrafts) {
      const draftEntries = Array.isArray(draft?.verified_requirements) ? draft.verified_requirements : [];
      for (const entry of draftEntries) {
        const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
        for (const vc of Array.isArray(entry?.verified_cases) ? entry.verified_cases : []) {
          const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
          if (!label || label.length < 4) continue;
          const norm = normalizeCaseLabel(label);
          if (acceptedNormSet.has(norm)) continue;
          const tf = typeof vc?.test_file === 'string' ? vc.test_file.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
          const tn = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
          const dTokens = tokenizeIdentifierAware(label);
          // Consider covered only if an accepted case shares >= 65% of distinctive tokens (not merely a generic shared word like `ASGI`).
          const coveredBySemanticOverlap =
            dTokens.length > 0 &&
            acceptedCases.some((ac) => {
              if (!ac.tokens.length) return false;
              const acSet = new Set(ac.tokens);
              const shared = dTokens.filter((tok) => corpusMatchesToken(acSet, ac.norm, tok));
              return shared.length >= Math.max(2, Math.ceil(dTokens.length * 0.65)) ||
                (dTokens.length === 1 && shared.length === 1);
            });
          if (coveredBySemanticOverlap) continue;
          if (!retractedMap.has(norm)) {
            retractedMap.set(norm, {
              reqId,
              caseLabel: label,
              testFile: tf,
              testName: tn,
              testStillCitedElsewhere: Boolean(tf && tn && acceptedTestPairs.has(`${tf}::${tn}`)),
            });
          }
        }
      }
    }
  }

  const unenumeratedSpecSignals = [];
  if (typeof specText === 'string' && specText.trim()) {
    const allCoveredText = acceptedCases.map((c) => c.norm).join(' \n ');
    const allCoveredTokens = new Set(acceptedCases.flatMap((c) => c.tokens));
    for (const sig of HIGH_SIGNAL_SPEC_PATTERNS) {
      const m = sig.re.exec(specText);
      if (!m) continue;
      const covered = sig.checkTerms.some((t) => corpusMatchesToken(allCoveredTokens, allCoveredText, t));
      if (!covered) {
        const excerpt = m[0].replace(/\s+/g, ' ').trim().slice(0, 160);
        unenumeratedSpecSignals.push({
          id: sig.id,
          label: sig.label,
          specExcerpt: excerpt,
        });
      }
    }
  }

  return {
    retractedClaims: [...retractedMap.values()],
    unenumeratedSpecSignals,
  };
}

function formatRetractionAuditLines(retractionAudit) {
  if (!retractionAudit) return [];
  const lines = [];
  if (retractionAudit.retractedClaims?.length > 0) {
    lines.push(
      'Certification claims dropped between an earlier rejected certification draft and the accepted submission (audit production code and tests directly — builders sometimes delete valid behavioral claims on retry instead of fixing or properly citing them):',
    );
    for (const rc of retractionAudit.retractedClaims.slice(0, 8)) {
      const cite = rc.testFile && rc.testName ? ` (originally cited ${rc.testFile} :: ${rc.testName})` : '';
      lines.push(`- [${rc.reqId || 'spec'}] Retracted claim ${JSON.stringify(rc.caseLabel)}${cite}`);
    }
  }
  if (retractionAudit.unenumeratedSpecSignals?.length > 0) {
    lines.push(
      'High-risk specification obligations with zero explicit mention in enumerated certification cases (verify implementation & tests directly against <spec>):',
    );
    for (const sig of retractionAudit.unenumeratedSpecSignals.slice(0, 5)) {
      lines.push(`- ${sig.label}: <spec> mentions ${JSON.stringify(sig.specExcerpt)}`);
    }
  }
  return lines;
}

function prioritizeVerifiedEntries(verifiedEntries, retractedReqIds = new Set()) {
  const RISK_RE = /\b(?:concurren|isolat|asgi|async|rollback|savepoint|export|public|error|fault|invalid|override|transitive|race|limit|budget)\b/i;
  return [...verifiedEntries]
    .map((entry, idx) => {
      const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
      const cases = Array.isArray(entry?.verified_cases) ? entry.verified_cases : [];
      let priority = 0;
      if (retractedReqIds.has(reqId)) priority += 30;
      if (cases.some((vc) => RISK_RE.test(String(vc?.case ?? '')))) priority += 12;
      if (idx >= 5) priority += 5; // Ensure later requirements (REQ-6, REQ-7) are not starved by FIFO!
      return { entry, idx, priority };
    })
    .sort((a, b) => b.priority - a.priority || a.idx - b.idx)
    .map((x) => x.entry);
}

/**
 * Format recorded `certification` (`verified_requirements` + `verified_cases`) and optional
 * on-disk test excerpts for isolated review so hollow or single-case tests claiming broader
 * scenarios (e.g. single-prefix tests certifying nested multi-prefix accumulation) are exposed.
 */
export function formatCertificationAuditBlock(
  certification,
  matrixRows = [],
  cwd = null,
  { fanOutChallenge = true, rejectedDrafts = [], specText = null } = {},
) {
  const verified = Array.isArray(certification?.verified_requirements)
    ? certification.verified_requirements
    : [];
  const retractionAudit = computeCertificationRetractionAudit({
    rejectedDrafts,
    acceptedCertification: certification,
    matrixRows,
    specText,
  });
  const retractionLines = formatRetractionAuditLines(retractionAudit);
  if (verified.length === 0) return retractionLines.join('\n');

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
  let charBudget = 5800;
  const retractedReqIds = new Set((retractionAudit.retractedClaims ?? []).map((r) => r.reqId).filter(Boolean));
  const orderedEntries = prioritizeVerifiedEntries(verified, retractedReqIds);
  for (const entry of orderedEntries) {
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

  if (rows.length === 0 && fanOutLines.length === 0 && retractionLines.length === 0) return '';
  return [
    ...retractionLines,
    ...fanOutLines,
    ...(rows.length > 0
      ? [
          'The builder submitted these requirement-to-test certification claims (unverified — inspect each cited test body and its production implementation to verify semantically that the test actually sets up the claimed scenario, such as nested/accumulated, compositional, or fault inputs rather than a single flat happy case, and asserts the required outcome value rather than merely executing without error; report any over-claimed test or unimplemented requirement case as blocking):',
          ...rows,
        ]
      : []),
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
 * Extract canonical obligation units `[{ id, clause, caseLabel, normCase, plannedTestFile?, verificationCommand? }]` from matrix rows.
 */
export function extractObligationUnits(matrixRows = []) {
  const units = [];
  for (const row of Array.isArray(matrixRows) ? matrixRows : []) {
    const id = typeof row?.id === 'string' ? row.id.trim() : '';
    if (!id) continue;
    const clause = typeof row?.clause === 'string' ? row.clause.trim() : '';
    const plannedTestFile =
      typeof row?.planned_test_file === 'string' && row.planned_test_file.trim()
        ? row.planned_test_file.trim()
        : undefined;
    const verificationCommand =
      typeof row?.verification_command === 'string' && row.verification_command.trim()
        ? row.verification_command.trim()
        : undefined;
    const cases = Array.isArray(row?.edge_or_fault_cases)
      ? row.edge_or_fault_cases.filter((c) => typeof c === 'string' && c.trim())
      : [];
    for (const c of cases) {
      units.push({
        id,
        clause,
        caseLabel: c.trim(),
        normCase: normalizeCaseLabel(c),
        ...(plannedTestFile ? { plannedTestFile } : {}),
        ...(verificationCommand ? { verificationCommand } : {}),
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

const CANONICAL_IMMUTABLE_MANIFESTS = new Set([
  'go.mod', 'go.sum', 'cargo.toml', 'cargo.lock', 'package.json', 'package-lock.json',
  'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'pyproject.toml', 'poetry.lock', 'uv.lock',
  'requirements.txt', 'gemfile', 'gemfile.lock', 'mix.exs', 'mix.lock', 'makefile',
]);

const RE_IMMUTABILITY_PHRASE =
  /(?:\b(?:never|do\s+not|don't|must\s+not|shall\s+not|cannot)\s+(?:modify|edit|change|touch|alter|update|add\s+(?:[\w-]+\s+){0,3}to)\b|\bleave\s+`?[\w./-]+`?\s+unchanged\b|\bkeep\s+`?[\w./-]+`?\s+unchanged\b|\bno\s+(?:changes?|modifications?|edits?)\s+to\s+`?[\w./-]+`?|\bunchanged\s+`?(?:go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|package\.json|pyproject\.toml|vendor\/?[\w./-]*)`?)/i;

const RE_EXISTING_SUITE_PHRASE =
  /(?:^(?:all\s+)?(?:existing|pre-?existing|baseline|upstream)\s+(?:[\w/-]+\s+){0,4}(?:tests?|suites?|subsets?|regressions?)\b[\s\S]*\b(?:pass|passing|green|intact|succeed|continue\s+to\s+pass)\b|\b(?:existing|pre-?existing|baseline)\s+(?:[\w/-]+\s+){0,3}(?:test\s+subsets?|regression\s+tests?|test\s+suites?)\s+(?:still\s+)?(?:pass|green|intact)\b|\bno\s+regressions?\s+in\s+(?:existing|pre-?existing|baseline)\s+(?:[\w/-]+\s+){0,3}(?:tests?|suites?)\b)/i;

export function classifyObligationConstraint(unitOrText, trackedFiles = null) {
  const caseText = typeof unitOrText === 'string' ? unitOrText : String(unitOrText?.caseLabel ?? '');
  const clauseText = typeof unitOrText === 'object' && unitOrText ? String(unitOrText?.clause ?? '') : '';
  const combined = `${caseText} ${clauseText}`.trim();

  // A row can group unrelated cases with a file constraint. Only use the
  // clause for immutability when the case itself names the protected path.
  const explicitInvariant = RE_IMMUTABILITY_PHRASE.test(caseText);
  if (explicitInvariant || RE_IMMUTABILITY_PHRASE.test(clauseText)) {
    const scopeText = explicitInvariant ? caseText : caseText.trim() || clauseText;
    const candidates = new Set();
    for (const m of scopeText.matchAll(/`([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8}|vendor(?:\/[A-Za-z0-9_./-]*)?)`/g)) {
      candidates.add(m[1].replace(/^\.\//, ''));
    }
    for (const m of scopeText.matchAll(/\b([A-Za-z0-9_./-]+\.(?:mod|sum|toml|lock|json|yaml|yml|exs|txt|py|go|rs|mjs|js|ts)|vendor(?:\/[A-Za-z0-9_./-]*)?)\b/g)) {
      candidates.add(m[1].replace(/^\.\//, ''));
    }
    const targetPaths = [...candidates].filter((p) => {
      if (!explicitInvariant && !clauseText.includes(p)) return false;
      const lowerBase = basename(p).toLowerCase();
      if (p === 'vendor' || p.startsWith('vendor/')) return true;
      if (CANONICAL_IMMUTABLE_MANIFESTS.has(lowerBase)) return true;
      if (trackedFiles instanceof Set && trackedFiles.size > 0) return trackedFiles.has(p);
      return p.includes('/');
    });
    if (targetPaths.length > 0) {
      return { kind: 'immutability_invariant', targetPaths };
    }
  }

  if (
    RE_EXISTING_SUITE_PHRASE.test(caseText.trim()) ||
    (/^(?:existing|pre-?existing|baseline)\s+(?:[\w-]+\s+){0,2}(?:tests?|suites?|subsets?)$/i.test(caseText.trim()) &&
      RE_EXISTING_SUITE_PHRASE.test(combined))
  ) {
    return { kind: 'existing_suite_obligation', targetPaths: [] };
  }

  if (/\b(?:generated\s+(?:file|filename|artifact|output)s?|emitted\s+file(?:name)?s?|consumer-visible\s+files?)\b/i.test(combined)) {
    return { kind: 'generated_artifact_obligation', targetPaths: [] };
  }
  return { kind: 'runtime_behavior_obligation', targetPaths: [] };
}

function inspectGitBaselineFiles(cwd, baseRef = 'HEAD') {
  const trackedFiles = new Set();
  const headTestFiles = new Set();
  const dirtyRepoPaths = new Set();
  if (!cwd) return { trackedFiles, headTestFiles, dirtyRepoPaths: [] };

  try {
    const lsOut = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', baseRef || 'HEAD'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const raw of lsOut.split(/\r?\n/)) {
      const rel = raw.trim().replaceAll('\\', '/');
      if (!rel) continue;
      trackedFiles.add(rel);
      if (RE_LIKELY_TEST_PATH.test(rel)) headTestFiles.add(rel);
    }
  } catch {
    // Non-git directory fallback
  }

  try {
    const stOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const raw of stOut.split(/\r?\n/)) {
      if (raw.length < 4) continue;
      const body = raw.slice(3).trim();
      const target = body.includes(' -> ') ? body.split(' -> ').at(-1).trim() : body;
      const clean = target.replace(/^"|"$/g, '').replaceAll('\\', '/');
      if (clean) dirtyRepoPaths.add(clean);
    }
  } catch {
    // Non-git directory fallback
  }

  return { trackedFiles, headTestFiles, dirtyRepoPaths: [...dirtyRepoPaths] };
}

export function verifyImmutabilityTargets(cwd, targetPaths = [], baseRef = 'HEAD') {
  if (!cwd || !Array.isArray(targetPaths) || targetPaths.length === 0) {
    return { ok: false, dirtyPaths: [] };
  }
  const dirty = new Set();
  try {
    const diffOut = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '--name-only', baseRef || 'HEAD', '--', ...targetPaths], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const ln of diffOut.split(/\r?\n/)) {
      const rel = ln.trim().replaceAll('\\', '/');
      if (rel) dirty.add(rel);
    }
    const stOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '--', ...targetPaths], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const ln of stOut.split(/\r?\n/)) {
      if (ln.length < 4) continue;
      const rel = ln.slice(3).trim().replace(/^"|"$/g, '').replaceAll('\\', '/');
      if (rel) dirty.add(rel);
    }
  } catch {
    return { ok: false, dirtyPaths: [...dirty].sort() };
  }
  return { ok: dirty.size === 0, dirtyPaths: [...dirty].sort() };
}

export function commandExecutedPreExistingTests(command, cwd, headTestFiles) {
  if (typeof command !== 'string' || !(headTestFiles instanceof Set) || !headTestFiles.size) return false;
  const cmd = resolveNpmScriptTestCommand(stripExecutionWrappersAndEnv(command), cwd);
  if (!cmd) return false;
  const cls = classifyVerifiedTestsFromCommand(cmd, cwd);
  const matches = (predicate) => {
    for (const file of headTestFiles) {
      if (predicate(file) && (!cwd || existsSync(join(cwd, file)))) return true;
    }
    return false;
  };
  const pythonTest = (file) => /(?:^|\/)test[^/]*\.py$|_test\.py$/.test(file);
  // Only selected targets count. A path in an exclusion or an unrelated
  // command is not evidence, even when it matches a tracked path verbatim.
  for (const target of cls.testPaths) {
    if (typeof target === 'string') {
      // Go file lists also depend on the invocation's directory and -run filter.
      if (target.endsWith('_test.go')) continue;
      if (headTestFiles.has(target) && (!cwd || existsSync(join(cwd, target)))) return true;
    } else if (target?.directory) {
      const within = (file, dir) => dir === '.' || file === dir || file.startsWith(dir + '/');
      if (matches(file => pythonTest(file) && within(file, target.directory) &&
          !target.ignored.some(dir => within(file, dir)))) return true;
    }
  }
  for (const tool of cls.fullSuites ?? []) {
    if (['pytest', 'unittest'].includes(tool) && matches(pythonTest)) return true;
    if (tool === 'node' && matches(file => /(?:^|\/)(?:test\/.*|test|test-.+|.+[.-]test)\.[cm]?[jt]s$/.test(file))) return true;
    if (['vitest', 'jest', 'mocha', 'deno'].includes(tool) && matches(file => /\.[cm]?[jt]sx?$/.test(file))) return true;
    if (tool === 'mix' && matches(file => /_test\.exs$/.test(file))) return true;
    if (tool === 'cargo' && matches(file => file.endsWith('.rs'))) return true;
  }
  // Preserve leading GOFLAGS assignments. They can supply additional test selectors.
  const goCommand = /\bGOFLAGS=/.test(command) ? command : cmd;
  const segments = goCommand.includes('go') ? parseShellCommand(goCommand, cwd)?.segments : null;
  let prefix = '';
  for (const segment of segments ?? []) {
    const { tokens } = segment;
    const start = tokens.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
    // An indirect shell builtin can change directory or end the list early.
    if (['!', 'builtin', 'command', 'chdir'].includes(tokens[start]) || segment.expands || segment.dynamicPath) break;
    // A standalone assignment or export can affect every subsequent invocation.
    if (tokens.some((word, i) => i >= start && word.startsWith('GOFLAGS='))) break;
    if (['cd', 'pushd', 'popd'].includes(tokens[start])) {
      prefix = testDirectoryAfterChange(prefix, cwd, segment, start);
      continue;
    }
    if (prefix === null) continue;
    const flags = tokens.slice(0, start).findLast(word => word.startsWith('GOFLAGS='))?.slice(8).trim();
    const go = goTestSegmentSelection(segment, flags);
    if (!go?.runsTests) continue;
    const packages = go.packages ?? (go.defaultPackage ? ['.'] : []);
    if (matches(file => {
      if (!file.endsWith('_test.go') || /^[._]/.test(posix.basename(file))) return false;
      const dir = posix.dirname(file);
      const selected = go.files.some(path => posix.join(prefix, path) === file) || packages.some(pkg => {
        const root = posix.join(prefix, pkg.replace(/\/\.\.\.\/?$/, '')).replace(/\/$/, '');
        if (dir === root) return true;
        if (!pkg.endsWith('/...') || (root !== '.' && !dir.startsWith(root + '/'))) return false;
        // Go's recursive wildcard skips hidden directories, testdata and vendored packages.
        const subdir = root === '.' ? dir : dir.slice(root.length + 1);
        return !/(?:^|\/)(?:[._]|testdata(?:\/|$)|vendor\/)/.test(subdir);
      });
      if (!selected || !go.run) return selected;
      const path = cwd && resolveCheckoutFile(cwd, file);
      return path && extractDeclaredTestLabels(readBoundedFileText(path), Infinity)
        .some(name => name.startsWith('Test') && !goRunExcludes(go.run, name));
    })) return true;
  }
  return /^(?:python3?\s+)?(?:\S*\/)?runtests\.py(?:\s|$)/.test(cmd) && matches(pythonTest);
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
  baseRef = 'HEAD',
  certification = null,
  workbenchDir = null,
  passingCommands = [],
  passingCommandsSinceLastEdit = [],
  editedPaths = [],
  specText = null,
  patchRevision = null,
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
  const baseline = inspectGitBaselineFiles(cwd, baseRef);

  const certifiedCaseKeys = new Set();
  const certifiedTestPaths = [];
  for (const entry of Array.isArray(certification?.verified_requirements) ? certification.verified_requirements : []) {
    const reqId = typeof entry?.req_id === 'string' ? entry.req_id.trim() : '';
    for (const vc of Array.isArray(entry?.verified_cases) ? entry.verified_cases : []) {
      const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
      const tf = typeof vc?.test_file === 'string' ? vc.test_file.trim() : '';
      if (reqId && label) certifiedCaseKeys.add(`${reqId}::${normalizeCaseLabel(label)}`);
      if (tf) certifiedTestPaths.push(tf);
    }
  }

  const candidateTestPaths = new Set([
    ...(Array.isArray(editedPaths) ? editedPaths : []),
    ...baseline.dirtyRepoPaths,
    ...certifiedTestPaths,
  ]);

  const editedTestFiles = [];
  if (cwd) {
    for (const rawPath of candidateTestPaths) {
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

  // Dispatch obligations by kind rather than forcing immutability (`never modify go.mod`) or
  // existing-suite (`existing relevant test subsets pass`) obligations into `editedTestFiles`!
  const immutabilityChecks = [];
  const violatedImmutabilityObligations = [];
  const existingSuiteObligations = [];
  const unsatisfiedExistingSuiteObligations = [];
  const runtimeObligations = [];

  let ranAnyPreExistingSuite;

  for (const unit of initialObligations) {
    const cls = classifyObligationConstraint(unit, baseline.trackedFiles);
    if (cls.kind === 'immutability_invariant') {
      const check = verifyImmutabilityTargets(cwd, cls.targetPaths, baseRef);
      immutabilityChecks.push({ unit, targetPaths: cls.targetPaths, ok: check.ok, dirtyPaths: check.dirtyPaths });
      if (!check.ok) {
        violatedImmutabilityObligations.push({ ...unit, targetPaths: cls.targetPaths, dirtyPaths: check.dirtyPaths });
      }
      continue;
    }
    if (cls.kind === 'existing_suite_obligation') {
      ranAnyPreExistingSuite ??= fresh.permanent.some((cmd) => commandExecutedPreExistingTests(cmd, cwd, baseline.headTestFiles));
      existingSuiteObligations.push({ unit, satisfied: ranAnyPreExistingSuite });
      if (!ranAnyPreExistingSuite) {
        unsatisfiedExistingSuiteObligations.push(unit);
      }
      continue;
    }
    runtimeObligations.push({ ...unit, kind: cls.kind });
  }

  // Certification can supply case coverage, but a later edit invalidates the run.
  const needsCoverage = runtimeObligations.filter(
    (unit) => !certifiedCaseKeys.has(`${unit.id}::${unit.normCase}`),
  );
  const uncoveredObligations = findUncoveredInitialObligations(needsCoverage, editedTestFiles);
  const hasFreshPermanentTestRun = fresh.permanent.length > 0;
  const onlyStaticOrWorkbenchSinceEdit =
    !hasFreshPermanentTestRun && (fresh.workbench.length > 0 || fresh.staticChecks.length > 0);

  const modeScopeStatus = evaluatePlannedModeScopeObligations({
    matrixRows: baseRows,
    activeRows: currentMatrixRows.length > 0 ? currentMatrixRows : baseRows,
    specText,
    cwd,
    editedPaths: [...(Array.isArray(editedPaths) ? editedPaths : []), ...baseline.dirtyRepoPaths],
    freshPermanentCommands: fresh.permanent,
    allPermanentCommands: all.permanent,
  });

  return {
    initialMatrixRows: baseRows,
    initialObligations,
    activeObligations,
    runtimeObligations,
    immutabilityChecks,
    violatedImmutabilityObligations,
    existingSuiteObligations,
    unsatisfiedExistingSuiteObligations,
    uncoveredObligations,
    plannedModeScopes: modeScopeStatus.plannedModeScopes,
    unsatisfiedModeScopeObligations: modeScopeStatus.unsatisfiedModeScopeObligations,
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
    ...(typeof patchRevision === 'string' && patchRevision ? { patchRevision } : {}),
  };
}

const SAFE_TARGET_TOKEN_RE = /^(?:\.|\.\.\.|(?:\.\/)?[\w.-]+(?:\/[\w.-]+)*(?:\/\.\.\.)?\/?(?:::[A-Za-z0-9_[\].-]+)*)$/;
const SAFE_MODULE_TOKEN_RE = /^:?[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)*$/;
const SAFE_SELECTOR_TOKEN_RE = /^[\w.^$|*+?()[\]/:-]{1,96}$/;

const GO_VALUE_FLAGS = new Set([
  '-run', '-skip', '-bench', '-fuzz', '-count', '-cpu', '-p', '-parallel', '-timeout',
  '-mod', '-tags', '-exec', '-o', '-covermode', '-coverpkg', '-coverprofile', '-cpuprofile',
  '-memprofile', '-blockprofile', '-mutexprofile', '-trace', '-outputdir', '-vet',
  '-fuzztime', '-fuzzminimizetime', '-shuffle',
]);

const PYTEST_FACT_VALUE_FLAGS = new Set([
  '-k', '-m', '-c', '-o', '-p', '-r', '-n', '-W', '--tb', '--maxfail', '--rootdir',
  '--confcutdir', '--basetemp', '--durations', '--durations-min', '--ignore', '--ignore-glob',
  '--deselect', '--import-mode', '--capture', '--color', '--log-level', '--junitxml',
]);

function sanitizeTargetToken(raw, prefix = '') {
  const cleaned = String(raw ?? '').trim().replace(/^['"`]|['"`]+$/g, '').replaceAll('\\', '/');
  if (!cleaned || cleaned.startsWith('-') || cleaned.includes('..') && !cleaned.endsWith('/...') && cleaned !== '...') {
    return null;
  }
  if (cleaned.includes('$') || cleaned.includes('=') || cleaned.includes('://') || cleaned.includes('@')) {
    return null;
  }
  const combined = prefix && !cleaned.startsWith(':') && cleaned !== '...'
    ? (cleaned === '.' ? `./${prefix}` : `./${posix.join(prefix, cleaned.replace(/^\.\//, ''))}`)
    : cleaned;
  if (SAFE_TARGET_TOKEN_RE.test(combined) || SAFE_MODULE_TOKEN_RE.test(combined)) {
    return combined;
  }
  return null;
}

function sanitizeSelectorValue(kind, rawVal) {
  const val = String(rawVal ?? '').trim().replace(/^['"]|['"]$/g, '');
  if (!val) return `${kind}=<empty>`;
  if (SAFE_SELECTOR_TOKEN_RE.test(val)) return `${kind}=${val}`;
  return `${kind}=<filtered>`;
}

function stripSelfReportedCommandAnnotation(rawCommand) {
  let s = String(rawCommand ?? '').trim();
  let isLabeledWorkbench = false;
  if (/^workbench\s+probe:\s*/i.test(s)) {
    isLabeledWorkbench = true;
    s = s.replace(/^workbench\s+probe:\s*/i, '').trim();
  }
  // Strip trailing human prose summaries like ` (21 tests OK ...)` or ` (All 230 tests passed ...)`
  // without ever echoing any text from the stripped note.
  s = s.replace(/\s+\((?:\d+\s+tests?\b|ok\b|exit\s+\d+|baseline\b|FAILURES\b|nested\b|all\s+(?:suites\b|\d+\s+tests?\b|tests?\b))[^()]*\)\s*$/i, '').trim();
  return { commandText: s, isLabeledWorkbench };
}

function parseBoolFlagValue(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === '' || s === '1' || s === 't' || s === 'true') return true;
  if (s === '0' || s === 'f' || s === 'false') return false;
  return null;
}

/**
 * Extract strictly validated, provider-safe verification facts (`runner`, `targets`, `modes`,
 * `selectors`, `skippedAllOrEmpty`) from a shell command while redacting all environment
 * variable values, inline code, secrets, and arbitrary free-form shell text.
 */
export function extractVerificationCommandFacts(command, options = {}) {
  return parseVerificationCommand(command, options).map(({ rawRunFilter, rawSkipFilter, ...fact }) => fact);
}

// Keep unfiltered Go selectors local to the coverage check.
function parseVerificationCommand(command, { cwd = null, workbenchDir = null } = {}) {
  if (typeof command !== 'string' || !command.trim()) return [];
  const { commandText, isLabeledWorkbench } = stripSelfReportedCommandAnnotation(command);
  if (!commandText || /[\r\n]/.test(commandText)) return [];

  const parsed = parseShellCommand(commandText, cwd);
  const segments = parsed?.segments ?? null;
  if (!segments || segments.length === 0) return [];
  // Reject commands with fallback `||` or background `&` where exit status can mask failures.
  const split = splitShellCommand(commandText);
  if (split && !split.nested && split.commands.some(({ operator }) => operator === '||' || operator === '&')) {
    return [];
  }

  const facts = [];
  let currentDir = '';

  for (const seg of segments) {
    const rawTokens = seg.tokens ?? [];
    let idx = 0;
    // Consume leading env assignments, `env`, `timeout`, `time`, `nice` without recording values!
    while (idx < rawTokens.length) {
      const tok = rawTokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
        idx += 1;
        continue;
      }
      const base = posix.basename(tok);
      if (base === 'env' || base === 'time') {
        idx += 1;
        continue;
      }
      if (base === 'nice') {
        idx += 1;
        if (rawTokens[idx] === '-n' && rawTokens[idx + 1]) idx += 2;
        continue;
      }
      if (base === 'timeout' || base === 'gtimeout') {
        idx += 1;
        while (idx < rawTokens.length && rawTokens[idx].startsWith('-')) {
          if (/^-(?:k|s)$/.test(rawTokens[idx])) idx += 2;
          else idx += 1;
        }
        if (idx < rawTokens.length && /^\d+(?:\.\d+)?[smhd]?$/.test(rawTokens[idx])) idx += 1;
        continue;
      }
      break;
    }

    if (idx >= rawTokens.length) continue;
    const words = rawTokens.slice(idx);
    const cmd0 = posix.basename(words[0] ?? '');

    if (cmd0 === 'cd' || cmd0 === 'pushd' || cmd0 === 'popd') {
      currentDir = testDirectoryAfterChange(currentDir, cwd, seg, idx);
      continue;
    }
    if (currentDir === null || seg.masked || seg.expands || seg.dynamicPath) continue;

    // Workbench script detection (redacts full scratch/host path to `workbench/<script>`).
    const wbNorm = workbenchDir ? String(workbenchDir).replaceAll('\\', '/').replace(/\/+$/, '') : null;
    const scriptIndex = /^(?:node|python3?|bash|sh|bun)$/.test(cmd0) ? 1 : 0;
    const wbArg = words.slice(scriptIndex, scriptIndex + 1).find((w) => {
      const nw = String(w ?? '').replaceAll('\\', '/');
      return (wbNorm && nw.startsWith(wbNorm + '/')) || /\/workbench\/[\w.-]+$/.test(nw) || (currentDir === 'workbench' && /^\.\/[\w.-]+$/.test(nw));
    });
    if (wbArg || isLabeledWorkbench) {
      const baseScript = wbArg ? posix.basename(String(wbArg).replaceAll('\\', '/')) : null;
      const safeTarget = baseScript && /^[\w.-]{1,80}$/.test(baseScript) ? [`workbench/${baseScript}`] : [];
      const modes = words.includes('-race') ? ['race'] : [];
      facts.push({
        runner: 'workbench probe',
        targets: safeTarget,
        modes,
        selectors: [],
        skippedAllOrEmpty: false,
      });
      continue;
    }

    // 1. Go (`go test`, `go vet`)
    if (cmd0 === 'go' && (words[1] === 'test' || words[1] === 'vet')) {
      const sub = words[1];
      const targets = [];
      const modes = new Set();
      const selectors = [];
      let race = false;
      let short = false;
      let count = 1;
      let noExec = false;
      let implicitTarget = true;
      let rawRunFilter = null;
      let rawSkipFilter = null;

      for (let i = 2; i < words.length; i += 1) {
        const arg = words[i].replace(/^--(?=\w)/, '-');
        // Arguments after -args belong to the test binary, not the Go driver.
        if (arg === '--' || arg === '-args') break;
        if (!arg.startsWith('-')) {
          implicitTarget = false;
          const safe = sanitizeTargetToken(arg, currentDir);
          if (safe) targets.push(safe);
          continue;
        }
        if (/^-(?:c|n|h|help|list)(?:=|$)/.test(arg)) {
          noExec = true;
          if (arg === '-list') i += 1;
          continue;
        }
        if (/^-race(?:=|$)/.test(arg)) {
          const val = arg.includes('=') ? parseBoolFlagValue(arg.slice(6)) : true;
          if (val !== null) race = val;
          continue;
        }
        if (/^-short(?:=|$)/.test(arg)) {
          const val = arg.includes('=') ? parseBoolFlagValue(arg.slice(7)) : true;
          if (val !== null) short = val;
          continue;
        }
        if (/^-(?:msan|asan)(?:=|$)/.test(arg)) {
          const val = arg.includes('=') ? parseBoolFlagValue(arg.slice(arg.indexOf('=') + 1)) : true;
          if (val) modes.add('sanitizer');
          continue;
        }
        const eqIdx = arg.indexOf('=');
        const flagName = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
        if (GO_VALUE_FLAGS.has(flagName)) {
          const val = eqIdx >= 0 ? arg.slice(eqIdx + 1) : (words[++i] ?? '');
          if (flagName === '-count') {
            const parsedCount = Number(val);
            if (Number.isFinite(parsedCount)) count = parsedCount;
          } else if (flagName === '-run') {
            rawRunFilter = val;
            selectors.push(sanitizeSelectorValue('run', val));
          } else if (flagName === '-skip') {
            rawSkipFilter = val;
            selectors.push(sanitizeSelectorValue('skip', val));
          } else if (flagName === '-bench' && val) {
            modes.add('bench');
          }
          continue;
        }
        if (arg.includes('=') || /^-(?:v|x|json|failfast|cover|work|trimpath|a|buildvcs|modcacherw)$/.test(arg)) continue;
        // Unknown options can take arbitrary values, including path-shaped secrets.
        implicitTarget = false;
        break;
      }

      if (race) modes.add('race');
      if (short) modes.add('short');
      if (sub === 'test' && (noExec || count === 0)) modes.add('no-exec');
      if (implicitTarget) {
        const target = sanitizeTargetToken('.', currentDir);
        if (target) targets.push(target);
      }
      const emptyRun = rawRunFilter !== null && (rawRunFilter === '' || rawRunFilter === '^$' || rawRunFilter === '$^');
      const skipAll = rawSkipFilter !== null && /^(?:\.\*|\.\+|\^\.\*\$?|\^Test)$/.test(rawSkipFilter);
      facts.push({
        runner: `go ${sub}`,
        targets: targets.slice(0, 8),
        modes: [...modes],
        selectors: selectors.slice(0, 4),
        rawRunFilter,
        rawSkipFilter,
        skippedAllOrEmpty: sub === 'test' && (noExec || count === 0 || emptyRun || skipAll),
      });
      continue;
    }

    // 2. Python (`pytest`, `python -m pytest`, `python -m unittest`, `tests/runtests.py`)
    const isPythonBin = /^(?:python3?(?:\.\d+)?|pypy3?)$/.test(cmd0);
    const isPytestDirect = cmd0 === 'pytest' || cmd0 === 'py.test';
    const isPytestMod = isPythonBin && words[1] === '-m' && (words[2] === 'pytest' || words[2] === 'py.test');
    const isUnittestMod = isPythonBin && words[1] === '-m' && words[2] === 'unittest';
    const isDjangoRuntests =
      (isPythonBin && /(?:^|\/)runtests\.py$/.test(words[1] ?? '')) ||
      /(?:^|\/)runtests\.py$/.test(words[0] ?? '');

    if (isPytestDirect || isPytestMod) {
      const args = words.slice(isPytestMod ? 3 : 1);
      const targets = [];
      const modes = [];
      const selectors = [];
      let noExec = false;
      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (/^--(?:collect-?only|co|setup-?(?:only|plan))$/.test(arg)) {
          noExec = true;
          continue;
        }
        const eqIdx = arg.indexOf('=');
        const flagName = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
        if (PYTEST_FACT_VALUE_FLAGS.has(flagName)) {
          const val = eqIdx >= 0 ? arg.slice(eqIdx + 1) : (args[++i] ?? '');
          if (flagName === '-k') selectors.push(sanitizeSelectorValue('k', val));
          else if (flagName === '-m') selectors.push(sanitizeSelectorValue('m', val));
          else if (flagName === '--ignore') {
            const safeIgn = sanitizeTargetToken(val, currentDir);
            if (safeIgn) selectors.push(`ignore=${safeIgn}`);
          }
          continue;
        }
        if (arg.startsWith('-')) {
          if (arg.includes('=') || /^-[qvxs]+$|^--(?:verbose|quiet|disable-warnings|strict-markers|lf|ff|pdb|no-header)$/.test(arg)) continue;
          break;
        }
        const safe = sanitizeTargetToken(arg, currentDir);
        if (safe) targets.push(safe);
      }
      if (noExec) modes.push('no-exec');
      facts.push({
        runner: 'pytest',
        targets: targets.slice(0, 8),
        modes,
        selectors: selectors.slice(0, 4),
        skippedAllOrEmpty: noExec,
      });
      continue;
    }

    if (isDjangoRuntests || isUnittestMod) {
      const startIdx = isUnittestMod ? 3 : (isPythonBin ? 2 : 1);
      const args = words.slice(startIdx);
      const targets = [];
      const selectors = [];
      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === 'discover' && i === 0) continue;
        if (/^(?:-[vkstp]|--(?:verbosity|parallel|settings|start-directory|top-level-directory))$/.test(arg)) {
          const val = args[++i] ?? '';
          if (arg === '-k') selectors.push(sanitizeSelectorValue('k', val));
          continue;
        }
        if (arg.startsWith('-')) {
          if (arg.includes('=') || /^-(?:q|f|b)$/.test(arg)) continue;
          break;
        }
        const safe = sanitizeTargetToken(arg, currentDir);
        if (safe) targets.push(safe);
      }
      facts.push({
        runner: isDjangoRuntests ? 'django runtests.py' : 'python unittest',
        targets: targets.slice(0, 8),
        modes: [],
        selectors: selectors.slice(0, 4),
        skippedAllOrEmpty: false,
      });
      continue;
    }

    // 3. Rust Cargo (`cargo test`, `cargo nextest`, `cargo check`, `cargo clippy`)
    if (cmd0 === 'cargo' && ['test', 'nextest', 'check', 'clippy'].includes(words[1])) {
      const sub = words[1] === 'nextest' && words[2] === 'run' ? 'nextest' : words[1];
      const args = words.slice(words[1] === 'nextest' && words[2] === 'run' ? 3 : 2);
      const targets = [];
      const modes = [];
      let noExec = false;
      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === '--') break;
        if ((arg === '-p' || arg === '--package') && args[i + 1]) {
          const pkg = args[++i];
          if (/^[A-Za-z0-9_-]{1,64}$/.test(pkg)) targets.push(pkg);
          continue;
        }
        if (arg === '--test' && args[i + 1]) {
          const tn = args[++i];
          if (/^[A-Za-z0-9_-]{1,64}$/.test(tn)) targets.push(`test:${tn}`);
          continue;
        }
        if (arg === '--lib') modes.push('lib');
        else if (arg === '--tests') modes.push('tests');
        else if (arg === '--no-run') {
          noExec = true;
          modes.push('no-exec');
        }
      }
      facts.push({
        runner: `cargo ${sub}`,
        targets: targets.slice(0, 8),
        modes,
        selectors: [],
        skippedAllOrEmpty: noExec,
      });
      continue;
    }

    // 4. Node / JS / TS (`npx`, `node --test`, `vitest`, `jest`, `mocha`, `tsc`, `npm/pnpm/yarn/bun`)
    let jsWords = words;
    if ((cmd0 === 'npx' || cmd0 === 'bunx') && words[1]) {
      let k = 1;
      while (k < words.length && (words[k] === '-y' || words[k] === '--yes' || words[k] === '--no-install')) k += 1;
      jsWords = words.slice(k);
    }
    const jsCmd = posix.basename(jsWords[0] ?? '');

    if (jsCmd === 'tsc') {
      const modes = jsWords.includes('--noEmit') ? ['noEmit'] : [];
      const targets = [];
      for (let i = 1; i < jsWords.length; i += 1) {
        if ((jsWords[i] === '-p' || jsWords[i] === '--project') && jsWords[i + 1]) {
          const safe = sanitizeTargetToken(jsWords[++i], currentDir);
          if (safe) targets.push(safe);
        }
      }
      facts.push({ runner: 'tsc', targets: targets.slice(0, 4), modes, selectors: [], skippedAllOrEmpty: false });
      continue;
    }

    if (
      (jsCmd === 'node' && jsWords.includes('--test')) ||
      ['vitest', 'jest', 'mocha'].includes(jsCmd) ||
      (['npm', 'pnpm', 'yarn', 'bun'].includes(jsCmd) &&
        /^(?:test|typecheck|lint|check)$/.test(jsWords[1] === 'run' ? (jsWords[2] ?? '') : (jsWords[1] ?? '')))
    ) {
      const isPkgMgr = ['npm', 'pnpm', 'yarn', 'bun'].includes(jsCmd);
      const scriptIdx = isPkgMgr ? (jsWords[1] === 'run' ? 2 : 1) : 0;
      const runnerLabel = isPkgMgr
        ? `${jsCmd} ${jsWords[scriptIdx]}`
        : jsCmd === 'node'
          ? 'node --test'
          : jsCmd;
      const args = jsWords.slice(isPkgMgr ? scriptIdx + 1 : 1);
      const targets = [];
      const selectors = [];
      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === '--' || (arg === 'run' && i === 0 && jsCmd === 'vitest')) continue;
        if (arg === '--test' || /^--(?:run|bail|silent|runInBand|passWithNoTests|experimental-vm-modules)$/.test(arg)) continue;
        if (/^(?:-t|--test-name-pattern|--testNamePattern|--grep)$/.test(arg) && args[i + 1]) {
          selectors.push(sanitizeSelectorValue('filter', args[++i]));
          continue;
        }
        if (/^--(?:import|require|loader|config|reporter|test-timeout|maxWorkers)$/.test(arg) || /^-(?:r|c)$/.test(arg)) {
          i += 1;
          continue;
        }
        if (arg.startsWith('-')) {
          if (arg.includes('=') || /^--(?:coverage|watch|verbose|ci)$/.test(arg)) continue;
          break;
        }
        const safe = sanitizeTargetToken(arg, currentDir);
        if (safe) targets.push(safe);
      }
      facts.push({
        runner: runnerLabel,
        targets: targets.slice(0, 8),
        modes: [],
        selectors: selectors.slice(0, 4),
        skippedAllOrEmpty: false,
      });
      continue;
    }

    // 5. Make / CTest / Meson / Mix / Gradle / Maven / Git immutability check
    if (cmd0 === 'make') {
      const targets = [];
      let dirTarget = null;
      let goal = null;
      for (let i = 1; i < words.length; i += 1) {
        const arg = words[i];
        if (arg === '-C' && words[i + 1]) {
          dirTarget = sanitizeTargetToken(words[++i], currentDir);
          continue;
        }
        if ((arg === '-f' || arg === '--file') && words[i + 1]) {
          i += 1;
          continue;
        }
        if (arg.startsWith('-')) continue;
        if (/^(?:check|check-world|installcheck|installcheck-parallel|test)$/.test(arg)) {
          goal = arg;
        }
      }
      if (goal) {
        if (dirTarget) targets.push(dirTarget);
        facts.push({ runner: `make ${goal}`, targets, modes: [], selectors: [], skippedAllOrEmpty: false });
      }
      continue;
    }

    if (cmd0 === 'mix' && (words[1] === 'test' || words[1] === 'compile')) {
      const targets = leadingTargets(words.slice(2), currentDir);
      facts.push({ runner: `mix ${words[1]}`, targets: targets.slice(0, 8), modes: [], selectors: [], skippedAllOrEmpty: false });
      continue;
    }

    if (/^(?:gradlew|gradle|mvnw|mvn)$/.test(cmd0)) {
      const isGradle = cmd0.startsWith('gradle');
      const targets = [];
      let noExec = false;
      for (let i = 1; i < words.length; i += 1) {
        const arg = words[i];
        if (arg === '--dry-run' || arg === '-m' || arg === '-DskipTests' || arg === '-DskipTests=true' || arg === '-Dmaven.test.skip=true') {
          noExec = true;
          continue;
        }
        if (arg === '-x' && /^(:[\w.-]+:)*(?:test|check|integrationTest)$/i.test(words[i + 1] ?? '')) {
          noExec = true;
          i += 1;
          continue;
        }
        if ((arg === '-pl' || arg === '--projects' || arg === '-p' || arg === '--project-dir') && words[i + 1]) {
          const mod = sanitizeTargetToken(words[++i], currentDir);
          if (mod) targets.push(mod);
          continue;
        }
        if (arg.startsWith('-')) continue;
        if (/^(?::[\w.-]+)*(?::?(?:test|check|integrationTest|verify))$/i.test(arg)) {
          targets.push(arg);
        }
      }
      if (targets.length > 0) {
        facts.push({
          runner: isGradle ? 'gradle' : 'mvn',
          targets: targets.slice(0, 6),
          modes: noExec ? ['no-exec'] : [],
          selectors: [],
          skippedAllOrEmpty: noExec,
        });
      }
      continue;
    }

    if ((cmd0 === 'ctest' || (cmd0 === 'meson' && words[1] === 'test'))) {
      const runner = cmd0 === 'ctest' ? 'ctest' : 'meson test';
      const args = words.slice(cmd0 === 'ctest' ? 1 : 2);
      const targets = leadingTargets(args, currentDir);
      facts.push({ runner, targets: targets.slice(0, 6), modes: [], selectors: [], skippedAllOrEmpty: false });
      continue;
    }

    if (cmd0 === 'git' && words[1] === 'diff' && words.includes('--exit-code')) {
      const dashDash = words.indexOf('--');
      const targets = dashDash >= 0
        ? words.slice(dashDash + 1).map((a) => sanitizeTargetToken(a, currentDir)).filter(Boolean)
        : [];
      facts.push({ runner: 'git diff --exit-code', targets: targets.slice(0, 6), modes: [], selectors: [], skippedAllOrEmpty: false });
      continue;
    }
  }

  return facts;
}

// Without a runner-specific option schema, only leading positionals are safe.
function leadingTargets(args, currentDir) {
  const end = args.findIndex(arg => arg.startsWith('-'));
  return args.slice(0, end < 0 ? args.length : end)
    .map(arg => sanitizeTargetToken(arg, currentDir)).filter(Boolean);
}

function formatSingleCommandFact(fact) {
  const parts = [fact.runner];
  if (fact.targets?.length > 0) parts.push(`targets=${fact.targets.join(' ')}`);
  if (fact.modes?.length > 0) parts.push(`modes=${fact.modes.join(',')}`);
  if (fact.selectors?.length > 0) parts.push(`selectors=${fact.selectors.join(',')}`);
  return parts.join(' | ');
}

// Review can use a different provider. Only forward known test invocations
// and validated structured facts (runner, checkout targets, detector mode, test selector),
// never arbitrary shell arguments, environment values, or inline values.
export function auditCommand(command, options = {}) {
  if (typeof command === 'string' && command.length <= 180 &&
      /^(?:node --test(?: tests?\/[\w./-]+\.[cm]?js)?|npx tsc --noEmit|npm test|npm run typecheck|cargo (?:check|test)|mix (?:compile|test)|go test \.\/\.\.\.)$/.test(command)) {
    return command;
  }
  const facts = extractVerificationCommandFacts(command, options);
  if (facts.length === 0) return '[command omitted]';
  return facts.map(formatSingleCommandFact).join(' && ');
}

function normalizeGoPackageDir(rawTarget) {
  const s = String(rawTarget ?? '').trim().replaceAll('\\', '/');
  if (!s || s === '.' || s === './') return '.';
  if (s === '...' || s === './...') return '...';
  const stripped = s.replace(/^\.\//, '').replace(/\/+$/, '');
  return stripped || '.';
}

function goTargetCoversRequiredPackage(observedTarget, requiredPkg) {
  const obs = normalizeGoPackageDir(observedTarget);
  const req = normalizeGoPackageDir(requiredPkg);
  if (obs.endsWith('.go')) {
    return posix.dirname(obs) === req;
  }
  if (obs === req) return true;
  if (obs === '...') {
    return req === '.' || !/(?:^|\/)(?:[._]|testdata(?:\/|$)|vendor\/)/.test(req);
  }
  if (obs.endsWith('/...')) {
    const root = obs.slice(0, -4) || '.';
    if (req === root) return true;
    if (root !== '.' && !req.startsWith(root + '/')) return false;
    const subdir = root === '.' ? req : req.slice(root.length + 1);
    return !/(?:^|\/)(?:[._]|testdata(?:\/|$)|vendor\/)/.test(subdir);
  }
  return false;
}

function resolveCheckoutDirectory(cwd, rawPath) {
  const cleaned = String(rawPath ?? '').trim();
  if (!cleaned || cleaned === '.') {
    try {
      const root = realpathSync(resolve(cwd));
      return lstatSync(root).isDirectory() ? root : null;
    } catch {
      return null;
    }
  }
  if (isExternalOrTraversalPath(cleaned)) return null;
  try {
    const root = realpathSync(resolve(cwd));
    const candidate = resolve(root, cleaned);
    if (!existsSync(candidate) || lstatSync(candidate).isSymbolicLink()) return null;
    const realTarget = realpathSync(candidate);
    const rel = relative(root, realTarget);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    if (!lstatSync(realTarget).isDirectory()) return null;
    return realTarget;
  } catch {
    return null;
  }
}

function goSelectorsExecuteTestsInPackage(cwd, requiredPkg, rawRunFilter, rawSkipFilter) {
  if (!rawRunFilter && !rawSkipFilter) return true;
  if (rawRunFilter !== null && (rawRunFilter === '' || rawRunFilter === '^$' || rawRunFilter === '$^')) return false;
  if (rawSkipFilter !== null && /^(?:\.\*|\.\+|\^\.\*\$?|\^Test)$/.test(rawSkipFilter)) return false;
  if (!cwd) return true;

  const pkgAbs = resolveCheckoutDirectory(cwd, requiredPkg);
  if (!pkgAbs) return true;

  const testNames = [];
  let goTestFileCount = 0;
  try {
    const stat = lstatSync(pkgAbs, { throwIfNoEntry: false });
    if (!stat?.isDirectory()) return true;
    for (const ent of readdirSync(pkgAbs, { withFileTypes: true })) {
      if (ent.isSymbolicLink() || !ent.isFile() || !ent.name.endsWith('_test.go') || /^[._]/.test(ent.name)) {
        continue;
      }
      goTestFileCount += 1;
      const abs = join(pkgAbs, ent.name);
      for (const fn of extractDeclaredTestLabels(readBoundedFileText(abs), 200)) {
        if (fn.startsWith('Test')) testNames.push(fn);
      }
    }
  } catch {
    return true;
  }

  if (goTestFileCount === 0 || testNames.length === 0) return false;

  let runRe = null;
  let skipRe = null;
  const topRun = rawRunFilter ? rawRunFilter.split('/')[0] : null;
  const topSkip = rawSkipFilter ? rawSkipFilter.split('/')[0] : null;
  try {
    if (topRun) runRe = new RegExp(topRun);
  } catch {
    runRe = null;
  }
  try {
    if (topSkip) skipRe = new RegExp(topSkip);
  } catch {
    skipRe = null;
  }

  return testNames.some((name) => {
    const matchesRun = !topRun || (runRe ? runRe.test(name) : !goRunExcludes([topRun], name));
    const excludedBySkip = Boolean(topSkip && (skipRe ? skipRe.test(name) : name.includes(topSkip)));
    return matchesRun && !excludedBySkip;
  });
}

export function evaluatePlannedModeScopeObligations({
  matrixRows = [],
  activeRows = [],
  specText = null,
  cwd = null,
  editedPaths = [],
  freshPermanentCommands = [],
  allPermanentCommands = [],
} = {}) {
  const specExplicitlyMandatesGoRace =
    typeof specText === 'string' &&
    /\bgo\s+test\b[^\n`]{0,100}\s-race\b|(?:^|[^\w-])-race\b[^\n]{0,80}\b(?:clean|pass|detector|schedul|rout|concurren)/i.test(specText);

  const dirtyGoPackages = new Set();
  for (const raw of editedPaths) {
    const rel = String(raw ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
    if (!rel.endsWith('.go')) continue;
    const dir = posix.dirname(rel);
    if (!/(?:^|\/)(?:testdata|vendor)(?:\/|$)/.test(dir)) {
      dirtyGoPackages.add(dir);
    }
  }

  // Map key `${mode}::${requiredPkg}` -> { mode, packageScope, reqIds: Set, displayTarget }
  const requiredMap = new Map();
  const addRequired = (mode, pkgScope, reqId) => {
    const norm = normalizeGoPackageDir(pkgScope);
    const key = `${mode}::${norm}`;
    if (!requiredMap.has(key)) {
      requiredMap.set(key, {
        mode,
        packageScope: norm,
        displayTarget: norm === '.' ? '.' : `./${norm}/`,
        reqIds: new Set(),
      });
    }
    if (reqId) requiredMap.get(key).reqIds.add(reqId);
  };

  for (const row of [...matrixRows, ...activeRows]) {
    const id = typeof row?.id === 'string' ? row.id.trim() : '';
    const vCmd = typeof row?.verification_command === 'string' ? row.verification_command.trim() : '';
    const plannedFile = typeof row?.planned_test_file === 'string' ? row.planned_test_file.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
    const cases = Array.isArray(row?.edge_or_fault_cases) ? row.edge_or_fault_cases : [];
    const rowText = `${row?.clause ?? ''} ${cases.join(' ')}`;

    const cmdFacts = vCmd ? extractVerificationCommandFacts(vCmd, { cwd }) : [];
    const goRaceFacts = cmdFacts.filter((f) => f.runner === 'go test' && f.modes.includes('race'));

    if (goRaceFacts.length > 0) {
      for (const gf of goRaceFacts) {
        for (const rawTarget of gf.targets) {
          const norm = normalizeGoPackageDir(rawTarget);
          if (norm === '...' || norm.endsWith('/...')) {
            const root = norm === '...' ? '.' : (norm.slice(0, -4) || '.');
            // Expand wildcard to dirty/planned packages within `root/...` to avoid broad untouched reruns.
            const matchingDirty = [...dirtyGoPackages].filter(
              (dp) => root === '.' || dp === root || dp.startsWith(root + '/'),
            );
            if (plannedFile.endsWith('.go')) {
              const pDir = posix.dirname(plannedFile);
              if (root === '.' || pDir === root || pDir.startsWith(root + '/')) {
                matchingDirty.push(pDir);
              }
            }
            if (matchingDirty.length > 0) {
              for (const dp of matchingDirty) addRequired('race', dp, id);
            } else {
              addRequired('race', root, id);
            }
          } else if (norm.endsWith('.go')) {
            addRequired('race', posix.dirname(norm), id);
          } else {
            addRequired('race', norm, id);
          }
        }
      }
    } else if (/(?:^|[^\w-])-race\b|\brace\s+detector\b/i.test(rowText) && plannedFile.endsWith('.go')) {
      addRequired('race', posix.dirname(plannedFile), id);
    }
  }

  const dirHasGoTests = (pkgDir) => {
    if (!cwd) return true;
    try {
      const full = pkgDir === '.' ? cwd : join(cwd, pkgDir);
      return readdirSync(full).some((name) => name.endsWith('_test.go'));
    } catch {
      return false;
    }
  };

  if (specExplicitlyMandatesGoRace && dirtyGoPackages.size > 0) {
    for (const dp of dirtyGoPackages) {
      // When the spec mandates -race, enforce it across every dirty Go package that has tests
      // (or all dirty packages if the matrix planned no -race scope yet), so a narrow subpackage
      // entry in the matrix cannot exempt other modified packages from race verification.
      if (requiredMap.size === 0 || dirHasGoTests(dp)) {
        addRequired('race', dp, 'SPEC');
      }
    }
  }

  const plannedModeScopes = [...requiredMap.values()].map((entry) => ({
    mode: entry.mode,
    packageScope: entry.packageScope,
    displayTarget: entry.displayTarget,
    reqIds: [...entry.reqIds],
  }));

  if (plannedModeScopes.length === 0) {
    return { plannedModeScopes: [], unsatisfiedModeScopeObligations: [] };
  }

  const parseObservedGoFacts = (cmds) =>
    cmds.flatMap((cmd) => parseVerificationCommand(cmd, { cwd }).filter((f) => f.runner === 'go test'));

  const freshGoFacts = parseObservedGoFacts(freshPermanentCommands);
  const allGoFacts = parseObservedGoFacts(allPermanentCommands);

  const unsatisfied = [];
  for (const req of plannedModeScopes) {
    const satisfiedSinceEdit = freshGoFacts.some(
      (f) =>
        !f.skippedAllOrEmpty &&
        f.modes.includes(req.mode) &&
        f.targets.some((t) => goTargetCoversRequiredPackage(t, req.packageScope)) &&
        goSelectorsExecuteTestsInPackage(cwd, req.packageScope, f.rawRunFilter, f.rawSkipFilter),
    );
    if (satisfiedSinceEdit) continue;

    const ranWithoutMode = freshGoFacts.some(
      (f) =>
        !f.skippedAllOrEmpty &&
        !f.modes.includes(req.mode) &&
        f.targets.some((t) => goTargetCoversRequiredPackage(t, req.packageScope)),
    );
    const modeOnlyPackages = [
      ...new Set(
        allGoFacts
          .filter((f) => !f.skippedAllOrEmpty && f.modes.includes(req.mode))
          .flatMap((f) => f.targets),
      ),
    ];

    unsatisfied.push({
      ...req,
      ranWithoutMode,
      modeOnlyPackages,
    });
  }

  return {
    plannedModeScopes,
    unsatisfiedModeScopeObligations: unsatisfied,
  };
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
  if (Array.isArray(ledger.violatedImmutabilityObligations) && ledger.violatedImmutabilityObligations.length > 0) {
    const unknown = ledger.violatedImmutabilityObligations.find((v) => !v.dirtyPaths.length);
    if (unknown) {
      return { ok: false, reason: `[obligation-verification] Cannot verify protected paths for ${unknown.id} against the starting revision (${unknown.targetPaths.join(', ')}). Check the Git baseline before completing.` };
    }
    const desc = ledger.violatedImmutabilityObligations
      .slice(0, 4)
      .map((v) => `${v.id} (${JSON.stringify(v.caseLabel)} -> modified: ${v.dirtyPaths.join(', ')})`)
      .join('; ');
    return {
      ok: false,
      reason: `[obligation-verification] Immutability obligation violated by working-tree modifications: ${desc}. Restore the protected file(s) to their starting revision (e.g. git checkout -- <path>) rather than writing a unit test.`,
    };
  }
  if (Array.isArray(ledger.unsatisfiedExistingSuiteObligations) && ledger.unsatisfiedExistingSuiteObligations.length > 0) {
    const desc = ledger.unsatisfiedExistingSuiteObligations
      .slice(0, 4)
      .map((u) => `${u.id} (${JSON.stringify(u.caseLabel)})`)
      .join('; ');
    return {
      ok: false,
      reason: `[obligation-verification] Existing-suite obligation ${desc} cannot be satisfied by newly created test files alone. Run relevant pre-existing repository regression tests after the latest edit and confirm they pass before completing.`,
    };
  }
  const needsRuntimeTest =
    !Array.isArray(ledger.runtimeObligations) || ledger.runtimeObligations.length > 0 || (ledger.uncoveredObligations?.length ?? 0) > 0;
  if (needsRuntimeTest && !ledger.hasFreshPermanentTestRun) {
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
    const modeNote =
      Array.isArray(ledger.plannedModeScopes) && ledger.plannedModeScopes.length > 0
        ? ` Include planned execution mode(s): ${ledger.plannedModeScopes.map((m) => `-${m.mode} on ${m.displayTarget}${m.reqIds.length ? ` (${m.reqIds.join(',')})` : ''}`).join('; ')}.`
        : '';
    return {
      ok: false,
      reason: `[obligation-verification] ${detail} Before completing, run a passing repository test command covering your initial verification obligations (${ledger.initialObligations.slice(0, 5).map((u) => `${u.id}: ${u.caseLabel}`).join('; ')}).${modeNote}`,
    };
  }
  if (Array.isArray(ledger.unsatisfiedModeScopeObligations) && ledger.unsatisfiedModeScopeObligations.length > 0) {
    return {
      ok: false,
      reason: formatPlannedModeScopeGapHold(ledger.unsatisfiedModeScopeObligations),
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
export function formatObligationEvidenceAuditBlock(
  ledger,
  { certification = null, cwd = null, fanOutChallenge = true, rejectedDrafts = [], specText = null } = {},
) {
  if (!ledger) return '';
  const hasObligations = ledger.initialObligations.length > 0;
  const hasCert = Array.isArray(certification?.verified_requirements) && certification.verified_requirements.length > 0;
  const retractionAudit = computeCertificationRetractionAudit({
    rejectedDrafts,
    acceptedCertification: certification,
    matrixRows: ledger.initialMatrixRows,
    specText,
  });
  const retractionLines = formatRetractionAuditLines(retractionAudit);
  if (!hasObligations && !hasCert && retractionLines.length === 0) return '';

  const sections = [];
  if (retractionLines.length > 0) {
    sections.push(retractionLines.join('\n'));
  }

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
    `Observed verification evidence reconstructed by category from session execution${ledger.patchRevision ? ` (revision: ${ledger.patchRevision})` : ''}:`,
    `- Permanent repository runtime test commands (since last edit): ${ledger.permanentTests.sinceLastEdit.length ? ledger.permanentTests.sinceLastEdit.slice(0, 6).map((c) => JSON.stringify(auditCommand(c, { cwd }))).join(', ') : 'NONE'}`,
    `- Exploratory workbench probes (outside repo — NOT permanent regression tests): ${ledger.workbenchProbes.all.length ? ledger.workbenchProbes.all.slice(0, 4).map((c) => JSON.stringify(auditCommand(c, { cwd }))).join(', ') : 'none'}`,
    `- Static / compile / type checks (do NOT prove runtime behavior): ${ledger.staticChecks.all.length ? ledger.staticChecks.all.slice(0, 4).map((c) => JSON.stringify(auditCommand(c, { cwd }))).join(', ') : 'none'}`,
    ...(Array.isArray(ledger.unsatisfiedModeScopeObligations) && ledger.unsatisfiedModeScopeObligations.length > 0
      ? [
          `- PLANNED EXECUTION MODE / PACKAGE SCOPE GAP: ${ledger.unsatisfiedModeScopeObligations.map((g) => `${g.reqIds.join('/') || 'PLAN'} required -${g.mode} on ${g.displayTarget}${g.modeOnlyPackages.length ? ` (-${g.mode} only ran on ${g.modeOnlyPackages.join(', ')})` : ' (-' + g.mode + ' never ran)'}${g.ranWithoutMode ? `; ${g.displayTarget} ran without -${g.mode}` : ''}`).join('; ')}`,
        ]
      : []),
    ...(Array.isArray(ledger.immutabilityChecks) && ledger.immutabilityChecks.length > 0
      ? [
          `- Immutability constraints verified against git diff: ${ledger.immutabilityChecks.map((ic) => `${ic.unit.id} (${JSON.stringify(ic.unit.caseLabel)}) -> ${ic.ok ? 'CLEAN' : !ic.dirtyPaths.length ? 'UNVERIFIED' : `MODIFIED (${ic.dirtyPaths.join(', ')})`}`).join('; ')}`,
        ]
      : []),
    ...(Array.isArray(ledger.uncoveredObligations) && ledger.uncoveredObligations.length > 0
      ? [
          `- POTENTIALLY UNTESTED INITIAL OBLIGATIONS (zero matching terms detected in tests in edited files — inspect production code and tests carefully!): ${ledger.uncoveredObligations.map((u) => `${u.id}: ${JSON.stringify(u.caseLabel)}`).join(', ')}`,
        ]
      : []),
  ];

  let excerptBudget = 4500;
  if (hasCert && cwd) {
    const shownExcerpts = new Set();
    if (fanOutChallenge) {
      const fanOutLines = formatFanOutChallengeLines(
        analyzeCertificationFanOut(certification, cwd, { matrixRows: ledger.initialMatrixRows }),
        shownExcerpts,
      );
      if (fanOutLines.length > 0) evLines.push(...fanOutLines);
    }
    const retractedReqIds = new Set((retractionAudit.retractedClaims ?? []).map((r) => r.reqId).filter(Boolean));
    const orderedEntries = prioritizeVerifiedEntries(certification.verified_requirements, retractedReqIds);
    for (const entry of orderedEntries) {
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

export function formatPlannedModeScopeGapHold(unsatisfied = []) {
  if (!Array.isArray(unsatisfied) || unsatisfied.length === 0) return null;
  const details = unsatisfied.slice(0, 3).map((g) => {
    const label = g.reqIds?.length ? `${g.reqIds.join('/')} planned` : 'Specification requires';
    const subNote = g.modeOnlyPackages?.length
      ? ` (-${g.mode} only ran on ${g.modeOnlyPackages.join(', ')}${g.ranWithoutMode ? `, while ${g.displayTarget} ran without -${g.mode}` : ''})`
      : g.ranWithoutMode
        ? ` (${g.displayTarget} only ran without -${g.mode})`
        : '';
    return `${label} -${g.mode} verification on ${g.displayTarget}${subNote}`;
  });
  return `[obligation-verification] Planned execution mode and package scope have not coincided since your latest edit: ${details.join('; ')}. Run targeted -${unsatisfied[0].mode} tests covering ${unsatisfied.slice(0, 3).map((g) => g.displayTarget).join(' ')} (you may use -run targeting the relevant tests in that package rather than a slow full-repo rerun) before completing.`;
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

// Only infer named-test exclusions for a single invocation. Another one may run the test.
function goTestSelection(command, cwd, observedCommands) {
  if (typeof command !== 'string' || !command.includes('go')) return null;
  const segments = parseShellCommand(command, cwd)?.segments;
  if (segments?.length !== 1) return null;
  const go = goTestSegmentSelection(segments[0]);
  // A cited segment can follow a directory change, e.g. cd app && go test .
  // Its -run filter still applies, but the checkout root may not be its cwd.
  if (go?.packages && Array.isArray(observedCommands) &&
      commandMatchesObserved(command, observedCommands, { fromSegment: 1 })) return { ...go, packages: null };
  return go;
}

// Unknown flags can consume the next word or change the arguments forwarded to the test binary.
function goTestSegmentSelection({ tokens, expands, dynamicPath, filters, masked }, flags) {
  if (expands || dynamicPath || filters.length || masked) return null;
  const start = tokens.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
  if (tokens[start] !== 'go' || tokens[start + 1] !== 'test') return null;
  if (flags) {
    const options = flags.split(/\s+/);
    if (!options.every(option => option.startsWith('-'))) return null;
    tokens = tokens.toSpliced(start + 2, 0, ...options);
  }
  const packages = [];
  let filter;
  let count = 1;
  for (let i = start + 2; i < tokens.length; i++) {
    const arg = tokens[i];
    if (!arg.startsWith('-')) {
      packages.push(arg);
      continue;
    }
    if (/^-(?:race|cover|v|json|short|failfast)$/.test(arg)) continue;
    if (/^-(?:count|timeout|mod|tags|p|parallel|vet)(?:=|$)/.test(arg)) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : tokens[++i];
      if (/^-count(?:=|$)/.test(arg)) count = Number(value);
      continue;
    }
    if (filter !== undefined || !/^-run(?:=|$)/.test(arg)) return null;
    filter = arg === '-run' ? tokens[++i] : arg.slice(5);
    if (filter === undefined) return null;
  }
  const parts = filter?.split('/');
  const run = parts?.every(part => /^\^?[\w-]+\$?$/.test(part) || part === '^$') ? parts : null;
  const runsTests = count > 0 && (filter === undefined || run !== null);
  const files = packages.every(p => p.endsWith('.go') && !isExternalOrTraversalPath(p)) ? packages : [];
  // Import paths and other patterns need Go's own resolution.
  const local = packages.length > 0 && packages.every(p => /^\.(?:\/[\w-]+)*(?:\/\.\.\.)?\/?$/.test(p));
  return { run, runsTests, files, packages: local ? packages : null, defaultPackage: packages.length === 0 };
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

function stripExecutionWrappersAndEnv(segment) {
  let s = String(segment ?? '').trim();
  let changed = true;
  while (changed && s) {
    changed = false;
    const afterEnv = s.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)+/, '').trim();
    if (afterEnv !== s) {
      s = afterEnv;
      changed = true;
    }
    // Strip benign process wrappers (`timeout 900`, `timeout -k 10 900s`, `time`, `nice -n 10`, `env`)
    // that do not alter test target selection or exit-code success semantics.
    const afterWrap = s
      .replace(
        /^(?:g?timeout(?:\s+(?:--preserve-status|--foreground|-v|--verbose|-k\s+\S+|-s\s+\S+|--kill-after=\S+|--signal=\S+))*\s+\d+(?:\.\d+)?[smhd]?|time(?:\s+-[plv]+)?|nice(?:\s+-n\s+-?\d+)?|env)\s+/i,
        '',
      )
      .trim();
    if (afterWrap !== s) {
      s = afterWrap;
      changed = true;
    }
  }
  return s;
}

function normalizeChainForCommandMatch(commandText) {
  const list = splitShellCommand(String(commandText ?? '').trim());
  if (!list || list.nested || list.commands.some(({ operator }) => ['||', '|', '&', ';', '\n'].includes(operator))) {
    return stripExecutionWrappersAndEnv(commandText);
  }
  return list.commands.map(({ text }) => stripExecutionWrappersAndEnv(text)).join(' && ');
}

function commandMatchesObserved(claimedCmd, observedCommands, { fromSegment = 0, cwd, workbenchDir } = {}) {
  const claimed = stripExecutionWrappersAndEnv(claimedCmd.trim());
  const claimedChain = normalizeChainForCommandMatch(claimedCmd.trim());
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
    const activeSliceText = list.commands.slice(start).map(({ text }) => stripExecutionWrappersAndEnv(text)).join(' && ');
    const whole =
      (start === 0 && stripExecutionWrappersAndEnv(command) === claimed) ||
      activeSliceText === claimedChain;
    if (!whole && !list.commands.slice(start).some(({ text }) => stripExecutionWrappersAndEnv(text) === claimed)) continue;
    // A successful exit or exec can also stop the list before the check.
    if (!exitCodeProves(command, command)) continue;
    if (whole || !workbenchDir || !cwd) return true;
    // A bare segment must retain its evidence category when quoted without
    // preceding directory changes. Otherwise require the complete command.
    const kind = classifyVerificationCommandEvidence(claimed, { cwd, workbenchDir });
    let dir = cwd;
    for (const [i, { text }] of list.commands.entries()) {
      if (i >= start && stripExecutionWrappersAndEnv(text) === claimed &&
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
    baseRef = 'HEAD',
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
      const baseline = inspectGitBaselineFiles(cwd, baseRef);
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

      const validateCasesForEntry = (entry, requiredEdges, rowClause = '') => {
        const claimed = Array.isArray(entry.verified_cases) ? entry.verified_cases : [];
        // Pre-verify any immutability obligations (`never modify go.mod`) directly against `git diff`
        // so builders are never forced to write bogus runtime unit tests for unchanged-file constraints!
        const immutabilityEdgesSatisfied = new Set();
        for (const edgeCase of requiredEdges) {
          const edgeCls = classifyObligationConstraint({ caseLabel: edgeCase, clause: rowClause }, baseline.trackedFiles);
          if (edgeCls.kind === 'immutability_invariant') {
            const immCheck = verifyImmutabilityTargets(cwd, edgeCls.targetPaths, baseRef);
            if (!immCheck.ok && !immCheck.dirtyPaths.length) {
              issues.push(`requirement ${entry.req_id} cannot verify protected paths against the starting revision (${edgeCls.targetPaths.join(', ')})`);
            } else if (!immCheck.ok) {
              issues.push(
                `requirement ${entry.req_id} immutability obligation (${JSON.stringify(edgeCase)}) is violated by modifications to ${immCheck.dirtyPaths.join(', ')}; revert those file(s) before certifying`,
              );
            } else {
              immutabilityEdgesSatisfied.add(normalizeCaseLabel(edgeCase));
            }
          }
        }
        const remainingRequiredEdges = requiredEdges.filter(
          (ec) => !immutabilityEdgesSatisfied.has(normalizeCaseLabel(ec)),
        );
        if (remainingRequiredEdges.length > 0 && claimed.length === 0) {
          issues.push(
            `requirement ${entry.req_id} must list verified_cases mapping each matrix edge_or_fault_cases entry to { case, test_file, test_name }`,
          );
          return;
        }
        if (remainingRequiredEdges.length === 0 && claimed.length === 0) {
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
        const validCases = new Set(immutabilityEdgesSatisfied);
        const selection = goTestSelection(entry.last_run_command, cwd, observedPassingCommands);
        for (let j = 0; j < claimed.length; j += 1) {
          const vc = claimed[j];
          const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
          const caseCls = classifyObligationConstraint({ caseLabel: label, clause: rowClause }, baseline.trackedFiles);
          if (caseCls.kind === 'immutability_invariant') {
            const immCheck = verifyImmutabilityTargets(cwd, caseCls.targetPaths, baseRef);
            if (!immCheck.ok && !immCheck.dirtyPaths.length) {
              issues.push(`requirement ${entry.req_id} cannot verify protected paths against the starting revision (${caseCls.targetPaths.join(', ')})`);
            } else if (!immCheck.ok) {
              issues.push(
                `requirement ${entry.req_id} verified_cases[${j}] immutability constraint (${JSON.stringify(label)}) is violated by modifications to ${immCheck.dirtyPaths.join(', ')}`,
              );
            } else {
              validCases.add(normalizeCaseLabel(label));
            }
            continue;
          }
          if (enforceTypedEvidence && caseCls.kind === 'existing_suite_obligation') {
            const cmd = entry.last_run_command;
            const fresh = !hasEditedFile || !Array.isArray(observedPassingCommandsSinceLastEdit) ||
              (typeof cmd === 'string' && commandMatchesObserved(cmd, observedPassingCommandsSinceLastEdit, { cwd, workbenchDir }));
            if (!fresh || cmdEvidenceKind !== 'permanent_test' || !commandExecutedPreExistingTests(cmd, cwd, baseline.headTestFiles)) {
              const tf = typeof vc?.test_file === 'string' ? vc.test_file.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
              const citation = tf && !baseline.headTestFiles.has(tf) ? `cited test_file (${tf}) is newly created and ` : '';
              issues.push(
                `requirement ${entry.req_id} verified_cases[${j}] claims existing baseline tests pass (${JSON.stringify(label)}), but ${citation}last_run_command did not execute pre-existing repository tests after the latest edit. Run and cite pre-existing baseline tests.`,
              );
              continue;
            }
          }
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
          validateCasesForEntry(entry, requiredEdges, typeof row?.clause === 'string' ? row.clause : '');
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
    ...(parsed.ok && kind === 'certification' && parsed.value && typeof parsed.value === 'object'
      ? { parsedDraft: parsed.value }
      : {}),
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
