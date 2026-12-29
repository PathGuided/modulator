// Complexity-gated, scratchDir-isolated Junior-Coder Engineering Protocol.
// Enforces:
//   1. Pre-edit Requirements-to-Test Matrix before production code edits on complex specs
//   2. Compact Plan & Pivot notes (optional)
//   3. Done-Done Certification Gate at build completion
//
// Artifacts are stored strictly under <scratchDir>/junior-protocol/ (outside git checkout).
// Pure Node.js ESM, stdlib-only.

import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { exitCodeProves, isCurrentDirectoryTool, parseShellCommand, splitShellCommand } from './shell-command.mjs';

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

/**
 * Format recorded `certification` (`verified_requirements` + `verified_cases`) and optional
 * on-disk test excerpts for isolated review so hollow or single-case tests claiming broader
 * scenarios (e.g. single-prefix tests certifying nested multi-prefix accumulation) are exposed.
 */
export function formatCertificationAuditBlock(certification, matrixRows = [], cwd = null) {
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
  const loadTestText = (relPath) => {
    if (!cwd || typeof relPath !== 'string' || !relPath.trim()) return null;
    const key = relPath.trim();
    if (fileCache.has(key)) return fileCache.get(key);
    const resolved = resolveCheckoutFile(cwd, key);
    const text = resolved ? readBoundedFileText(resolved) : null;
    fileCache.set(key, text);
    return text;
  };

  const rows = [];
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
      const src = loadTestText(testFile);
      const hit = src ? extractCertificationTestExcerpt(src, testName, 14) : null;
      if (hit) {
        block += `\n    On-disk test excerpt (${testFile}:L${hit.startLine}..L${hit.endLine}):\n${hit.excerpt}`;
      }
      if (charBudget - block.length < 0) break;
      charBudget -= block.length;
      caseBlocks.push(block);
    }
    if (caseBlocks.length > 0) {
      rows.push(`${header}\n${caseBlocks.join('\n')}`);
    }
    if (charBudget <= 0) break;
  }

  if (rows.length === 0) return '';
  return [
    'The builder submitted these requirement-to-test certification claims (unverified — inspect each cited test body and its production implementation to verify semantically that the test actually sets up the claimed scenario, such as nested/accumulated, compositional, or fault inputs rather than a single flat happy case, and asserts the required outcome value rather than merely executing without error; report any over-claimed test or unimplemented requirement case as blocking):',
    ...rows,
  ].join('\n');
}

function normalizeCaseLabel(text) {
  return String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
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

function commandMatchesObserved(claimedCmd, observedCommands, { fromSegment = 0 } = {}) {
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
    const matches = (start === 0 && stripLeadingEnvAssignments(command) === claimed) ||
      list.commands.slice(start).some(({ text }) => stripLeadingEnvAssignments(text) === claimed);
    // A successful exit or exec can also stop the list before the check.
    if (matches && exitCodeProves(command, command)) return true;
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
    cwd = null,
    observedPassingCommands = null,
    observedPassingCommandsSinceLastEdit = null,
    hasEditedFile = false,
  } = {},
) {
  const fenced = /^```[^\n]*\n([\s\S]*)\n[ \t]*```$/.exec(payload.trim());
  const parsed = parseArtifactPayload(fenced ? fenced[1] : payload, kind);
  let issues = [];
  let requirementIds = [];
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

    // Deterministic $0-LLM verification of executed passing commands.
    if (Array.isArray(observedPassingCommands)) {
      let anyRanAfterLastEdit = false;
      for (const entry of entries) {
        if (!entry?.req_id || typeof entry.last_run_command !== 'string' || !entry.last_run_command.trim()) continue;
        if (!commandMatchesObserved(entry.last_run_command, observedPassingCommands)) {
          issues.push(
            `requirement ${entry.req_id} last_run_command (${JSON.stringify(entry.last_run_command)}) does not match any passing command executed in this session`,
          );
        } else if (
          Array.isArray(observedPassingCommandsSinceLastEdit) &&
          commandMatchesObserved(entry.last_run_command, observedPassingCommandsSinceLastEdit)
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
        if (claimed.length && onlyChecksNodeSyntax(entry.last_run_command, cwd)) {
          issues.push(`requirement ${entry.req_id} last_run_command only performs a syntax check and cannot run the named tests`);
          return;
        }
        const validCases = new Set();
        const selection = goTestSelection(entry.last_run_command, cwd, observedPassingCommands);
        for (let j = 0; j < claimed.length; j += 1) {
          const vc = claimed[j];
          const label = typeof vc?.case === 'string' ? vc.case.trim() : '';
          const testFile = typeof vc?.test_file === 'string' ? vc.test_file.trim() : '';
          const testName = typeof vc?.test_name === 'string' ? vc.test_name.trim() : '';
          let ok = true;
          if (!label) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] missing non-empty case`);
            ok = false;
          }
          if (!testFile) {
            issues.push(`requirement ${entry.req_id} verified_cases[${j}] missing checkout-relative test_file`);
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
    }
  }
  if (issues.length === 0) return { ok: true, value: parsed.value, requirementIds, issues };

  const hidden = issues.length - MAX_REPORTED_ISSUES;
  const listed = issues.slice(0, MAX_REPORTED_ISSUES).join('; ') + (hidden > 0 ? `; and ${hidden} more` : '');
  const advice = kind === 'certification'
    ? ' Certify only what a passing run verified. Submit a new matrix first if the recorded one no longer matches the task.'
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
