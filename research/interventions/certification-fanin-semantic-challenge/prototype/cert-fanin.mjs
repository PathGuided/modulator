// Language-Agnostic $0-LLM Certification Fan-In & Assertion-Density Triage (Study C).
//
// Inverts `done-certification.json` claims from requirement -> test into
// `(test_file, test_name) -> [claimed_requirements...]`, extracts the full test body
// across JS/TS/Python/Go/Rust/Elixir, counts assertion statements & error assertions,
// and flags omnibus / under-asserted tests for a focused line-to-claim proof check.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ASSERT_RE = /\b(?:assert(?:\.\w+)?|expect|assertEqual|assertTrue|assertFalse|assertThrows|assert_eq!|assert_ne!|assert!|t\.Error|t\.Fatal|require\.\w+)\s*\(/g;
const ERROR_ASSERT_RE = /\b(?:throws|rejects|raises|assertThrows|should_panic|expect_err|error|err|denied|rejected|rollback|4\d\d|5\d\d)\b/i;
const ERROR_CLAUSE_RE = /\b(?:throw|reject|error|fail|rollback|deny|denied|invalid|exception|refuse|block)\b/i;

export function extractFullTestBody(src, testName) {
  const lines = String(src ?? '').split(/\r?\n/);
  const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nameRe = new RegExp(`['"\`]${escaped}['"\`]|\\b${escaped}\\s*\\(`);
  let startIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (nameRe.test(lines[i])) {
      startIdx = i;
      break;
    }
  }
  if (startIdx === -1) return null;

  // Scan until next top-level test definition or closing brace of this test block (max 45 lines)
  let depth = 0;
  let sawOpen = false;
  let endIdx = Math.min(lines.length - 1, startIdx + 44);
  for (let i = startIdx; i <= endIdx; i += 1) {
    const line = lines[i];
    for (const ch of line) {
      if (ch === '{') { depth += 1; sawOpen = true; }
      else if (ch === '}') depth -= 1;
    }
    if (sawOpen && depth <= 0 && i > startIdx) {
      endIdx = i;
      break;
    }
  }

  return {
    startLine: startIdx + 1,
    endLine: endIdx + 1,
    body: lines.slice(startIdx, endIdx + 1).map((l, idx) => `L${startIdx + idx + 1}: ${l}`).join('\n'),
    rawBody: lines.slice(startIdx, endIdx + 1).join('\n'),
  };
}

/**
 * Invert certification claims into per-test fan-in & assertion-density audit records (`$0` LLM).
 */
export function analyzeCertificationFanIn(certification, matrixRows = [], cwd = null) {
  const clauseById = new Map();
  for (const row of matrixRows) {
    if (row?.id && row?.clause) clauseById.set(String(row.id).trim(), String(row.clause).trim());
  }

  const byTest = new Map();
  for (const entry of certification?.verified_requirements ?? []) {
    const reqId = String(entry?.req_id ?? '').trim();
    const clause = clauseById.get(reqId) ?? '';
    for (const vc of entry?.verified_cases ?? []) {
      const testFile = String(vc?.test_file ?? '').trim();
      const testName = String(vc?.test_name ?? '').trim();
      const caseLabel = String(vc?.case ?? '').trim();
      if (!testFile || !testName) continue;
      const key = `${testFile}::${testName}`;
      if (!byTest.has(key)) {
        byTest.set(key, { key, testFile, testName, claims: [] });
      }
      byTest.get(key).claims.push({ reqId, clause, caseLabel });
    }
  }

  const tests = [];
  for (const rec of byTest.values()) {
    let excerpt = null;
    if (cwd) {
      const abs = join(cwd, rec.testFile);
      if (existsSync(abs)) {
        excerpt = extractFullTestBody(readFileSync(abs, 'utf8'), rec.testName);
      }
    }
    const rawBody = excerpt?.rawBody ?? '';
    const assertionCount = (rawBody.match(ASSERT_RE) ?? []).length;
    const hasErrorAssertion = ERROR_ASSERT_RE.test(rawBody);
    const claimsErrorClause = rec.claims.some((c) => ERROR_CLAUSE_RE.test(`${c.clause} ${c.caseLabel}`));
    const distinctReqs = new Set(rec.claims.map((c) => c.reqId)).size;
    const fanIn = rec.claims.length;

    const flags = [];
    if (fanIn >= 2) flags.push(`high_fan_in(${fanIn}_claims_on_1_test)`);
    if (assertionCount < distinctReqs) flags.push(`assertion_deficit(${assertionCount}_asserts_for_${distinctReqs}_reqs)`);
    if (claimsErrorClause && !hasErrorAssertion) flags.push('error_clause_without_error_assertion');

    tests.push({
      ...rec,
      fanIn,
      distinctReqs,
      assertionCount,
      hasErrorAssertion,
      claimsErrorClause,
      flagged: flags.length > 0,
      flags,
      excerpt,
    });
  }

  tests.sort((a, b) => b.fanIn - a.fanIn || a.key.localeCompare(b.key));
  return {
    totalTestsCited: tests.length,
    flaggedTests: tests.filter((t) => t.flagged),
    allTests: tests,
  };
}

export function formatFanInSemanticChallenge(audit) {
  if (!audit?.flaggedTests?.length) return '';
  const lines = [
    '<certification_fanin_challenge>',
    'Deterministic certification triage flagged omnibus / under-asserted test(s) used to certify multiple distinct requirements:',
  ];
  for (const t of audit.flaggedTests) {
    lines.push(
      '',
      `TEST: ${t.testFile} :: "${t.testName}"`,
      `TRIAGE FLAGS: ${t.flags.join(', ')} (fanIn=${t.fanIn}, assertions=${t.assertionCount})`,
      'CLAIMED REQUIREMENTS:',
    );
    for (const c of t.claims) {
      lines.push(`  - ${c.reqId}: ${c.clause} [claimed case: "${c.caseLabel}"]`);
    }
    if (t.excerpt) {
      lines.push(`FULL TEST BODY (${t.testFile}:L${t.excerpt.startLine}..L${t.excerpt.endLine}):`, '```js', t.excerpt.body, '```');
    }
  }
  lines.push(
    '',
    'SEMANTIC VERIFICATION PROTOCOL:',
    'For EACH claimed requirement above, check the numbered test body line by line:',
    '1. Identify the exact assertion line(s) that would FAIL if that specific requirement were broken.',
    '2. If EVERY claimed requirement has explicit test setup + assertion coverage that would catch breaking it (and the production diff implements it), return "pass" — a multi-requirement test with explicit assertions for each clause is VALID.',
    '3. Return "needs_fix" ONLY when a claimed requirement has NO assertion in the cited test that would catch breaking it (or is buggy in production code), naming that exact req_id.',
    '</certification_fanin_challenge>',
  );
  return lines.join('\n');
}
