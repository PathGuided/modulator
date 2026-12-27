// $0-LLM (<1.5ms) Neyman-Pearson Dual-Anchor Advisory Review Escalator
// Targets packs/universal/pack.json ("escalate-advisory", lines 599-625),
// src/detectors/universal-review.mjs (defect_marked_advisory, lines 219-240),
// and src/review-gates.mjs (escalate_demoted_finding, lines 276-290).

const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|\.(?:test|spec|unit)\.[A-Za-z0-9]+$/i;

// Exact RE_DEFECT_LANGUAGE from src/detectors/helpers.mjs:140-141
export const RE_DEFECT_LANGUAGE =
  /\b(?:crash(?:es|ed|ing)?|uncaught|unhandled|exception|panic|segfault|data\s+loss|corrupt(?:s|ed|ion)?|race\s+condition|deadlock|infinite\s+loop|memory\s+leak|sql\s+injection|xss|csrf|bypass(?:es|ed)?|vulnerab(?:le|ility)|violat(?:es|ed|ing)\s+(?:the\s+)?spec|breaks?\s+(?:the\s+)?(?:spec|contract|api|behavior|invariant)|wrong\s+(?:result|value|output|status|exit\s+code)|incorrect(?:ly)?|null\s+deref|undefined\s+behavior|fails?\s+(?:when|if|on|to)\b|broken\b|regression\b|defect\b|bug\b)/i;

const OUT_OF_SCOPE_RE =
  /\b(?:future\s+enhancement|out\s+of\s+scope|follow-?up\s+pr|optional\s+(?:hardening|cleanup|refactor|nit)|nice\s+to\s+have|not\s+required\s+by\s+(?:the\s+)?spec)\b/i;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'when', 'into', 'must', 'should', 'will',
  'implement', 'function', 'return', 'returns', 'file', 'src', 'mjs', 'services', 'config', 'value',
  'values', 'input', 'output', 'result', 'error', 'exception', 'fails', 'fail', 'wrong', 'incorrect',
  'incorrectly', 'missing', 'instead', 'rather', 'than', 'currently', 'does', 'not', 'only', 'also',
  'using', 'uses', 'used', 'call', 'calls', 'called', 'pass', 'passes', 'passed', 'check', 'checks',
  'note', 'minor', 'advisory', 'unhandled', 'potential', 'possible', 'without', 'throwing', 'throw',
]);

export function detectShippedRegexAdvisoryDefect(reviewResult) {
  if (!reviewResult || reviewResult.verdict !== 'pass') return false;
  const findings = Array.isArray(reviewResult.findings) ? reviewResult.findings : [];
  if (findings.some((f) => f?.severity === 'blocking')) return false;
  return findings.some(
    (f) =>
      (f?.severity === 'advisory' || f?.severity === 'minor') &&
      typeof f.summary === 'string' &&
      RE_DEFECT_LANGUAGE.test(f.summary),
  );
}

export function formatShippedEscalateAdvisoryRefusal(reviewResult) {
  const findings = (Array.isArray(reviewResult?.findings) ? reviewResult.findings : []).filter(
    (f) => f && (f.severity === 'advisory' || f.severity === 'minor' || f.actionable === false),
  );
  const bullets = findings.map(
    (f) =>
      `- ${f.id ?? 'F1'} (${String(f.severity ?? 'advisory').toUpperCase()}, actionable: false, ${f.file ?? 'unknown'}): ${f.summary ?? ''}`,
  );
  return [
    'A defect is marked advisory while approving. Either promote it to a blocking finding or explain why it does not violate the requirements.',
    ...bullets,
    'Resubmit your review verdict via submit_verdict ("needs-fix" with actionable blocking finding(s) if it violates <specification>, or "pass" if it does not).',
  ].join('\n');
}

function normalizeStem(word) {
  const w = word.toLowerCase();
  if (w.length <= 3) return w;
  return w.replace(/(?:ing|ed|es|s)$/, '');
}

function extractDomainStems(text) {
  const decompounded = String(text ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const stems = new Set();
  for (const tok of decompounded.split(/[^a-z0-9]+/)) {
    if (tok.length < 3 || STOP_WORDS.has(tok)) continue;
    const st = normalizeStem(tok);
    if (st.length >= 3 && !STOP_WORDS.has(st)) stems.add(st);
  }
  return stems;
}

function extractCodeIdentifiers(text) {
  const ids = new Set();
  const raw = String(text ?? '');
  for (const m of raw.matchAll(/`([A-Za-z_$][A-Za-z0-9_$]*)`/g)) {
    ids.add(m[1]);
  }
  for (const m of raw.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g)) {
    const tok = m[1];
    // camelCase, PascalCase, SCREAMING_SNAKE_CASE, or snake_case
    if (/[a-z][A-Z]/.test(tok) || /^[A-Z][A-Z0-9_]{2,}$/.test(tok) || /[a-z0-9]_[a-z0-9]/i.test(tok)) {
      ids.add(tok);
    }
  }
  return [...ids];
}

function extractNumericLiterals(text) {
  const nums = new Set();
  for (const m of String(text ?? '').matchAll(/\b(\d+(?:_\d+)*(?:\.\d+)?)\b/g)) {
    nums.add(m[1].replace(/_/g, ''));
  }
  return nums;
}

function formatDiskAnchorFromMap(workspaceFiles, filePath, centerLine, windowLines = 6) {
  const src = workspaceFiles[filePath];
  if (typeof src !== 'string') return '';
  const lines = src.split('\n');
  const lineNum = Number.isInteger(centerLine) && centerLine >= 1 ? centerLine : 1;
  const start = Math.max(1, Math.min(lines.length, lineNum) - Math.floor(windowLines / 2));
  const end = Math.min(lines.length, start + windowLines - 1);
  const out = [`${filePath}:L${start}..L${end}`];
  for (let ln = start; ln <= end; ln++) {
    out.push(`  ${String(ln).padStart(3)}: ${lines[ln - 1]}`);
  }
  return out.join('\n');
}

function hasVerifiedSourceAnchor(workspaceFiles, candidateFile, text) {
  const cleanFile = String(candidateFile ?? '').trim().replace(/^\.\//, '');
  if (!cleanFile || TEST_FILE_RE.test(cleanFile) || !Object.hasOwn(workspaceFiles, cleanFile)) {
    return { ok: false, file: null, matchedSymbol: null };
  }
  const fileSrc = workspaceFiles[cleanFile];
  // Also collect 1-hop imported workspace module text so cross-file config constants verify cleanly
  let neighborhoodSrc = fileSrc;
  for (const fp of Object.keys(workspaceFiles)) {
    if (fp.startsWith('src/config/') || fp.startsWith('src/policies/')) {
      neighborhoodSrc += '\n' + workspaceFiles[fp];
    }
  }

  const ids = extractCodeIdentifiers(text);
  for (const id of ids) {
    if (id.length >= 3 && (fileSrc.includes(id) || neighborhoodSrc.includes(id))) {
      return { ok: true, file: cleanFile, matchedSymbol: id };
    }
  }
  return { ok: false, file: cleanFile, matchedSymbol: null };
}

function contradictsExplicitSpecAllowance(clause, claimText) {
  const c = clause.toLowerCase();
  const f = claimText.toLowerCase();

  // Case 1: Spec explicitly states best-effort / fire-and-forget / never fails on telemetry/hook errors, while advisory complains about swallowing/ignoring exception
  if (
    /\b(?:best-effort|fire-and-forget|swallow|never\s+throw|ignore\s+\w+\s+errors?)\b/.test(c) &&
    /\b(?:swallows?|ignores?|empty\s+catch|unhandled\s+exception)\b/.test(f)
  ) {
    return true;
  }

  // Case 2: Spec explicitly allows/normalizes empty inputs (`[]`, `""`, `0`) without throwing, while advisory complains it fails to throw / reject on empty/zero
  if (
    /\b(?:normalize\s+empty|empty\s+\w+\s+returns?|when\s+empty\s+return|accepts?\s+empty|zero-item|0\s+items?\s+returns?)\b/.test(c) &&
    /\b(?:empty|zero)\b/.test(f) &&
    /\b(?:throw|validation\s+error|reject|fails?\s+when)\b/.test(f)
  ) {
    return true;
  }

  // Case 3: Spec explicitly permits negative adjustments/credits or arbitrary namespaced IDs (`:` / `/`), while advisory flags negative/colon input as a validation bug/bypass
  if (
    /\b(?:namespaced|colons?|negative\s+(?:adjustment|credit|delta)s?\s+(?:are\s+)?(?:permitted|allowed|supported))\b/.test(c) &&
    /\b(?:colon|namespace|negative|strict\s+slug|bypass)\b/.test(f)
  ) {
    return true;
  }

  return false;
}

function evaluateSpecEntailment(specificationText, claimText, primaryFnName) {
  if (OUT_OF_SCOPE_RE.test(claimText)) {
    return { entailed: false, reason: 'explicit_out_of_scope_marker', matchedClause: null };
  }

  const clauses = String(specificationText ?? '')
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);

  // Check across ALL spec clauses if the claim directly contradicts an explicit spec allowance!
  for (const cl of clauses) {
    if (contradictsExplicitSpecAllowance(cl, claimText)) {
      return { entailed: false, reason: 'contradicts_explicit_spec_allowance', matchedClause: cl };
    }
  }

  const claimIds = new Set(extractCodeIdentifiers(claimText));
  if (primaryFnName) claimIds.delete(primaryFnName);
  const claimNums = extractNumericLiterals(claimText);
  const claimStems = extractDomainStems(claimText);

  let bestClause = null;
  let bestScore = 0;

  for (const cl of clauses) {
    // Skip pure header clause ("Specification #...: Implement fn(...) in src/...") when scoring constraint entailment
    const isHeaderOnly = /^Specification\s+#[A-Za-z0-9-]+:\s*Implement\b/i.test(cl) && !/\b(?:must|clamp|cap|round|exclude|deduct|fallback|status|limit|threshold|sort|filter)\b/i.test(cl);
    const clIds = extractCodeIdentifiers(cl).filter((x) => x !== primaryFnName);
    const clNums = extractNumericLiterals(cl);
    const clStems = extractDomainStems(cl);
    if (primaryFnName) {
      for (const st of extractDomainStems(primaryFnName)) clStems.delete(st);
    }

    let sharedSpecConstantsOrIds = 0;
    for (const id of clIds) {
      if (claimIds.has(id)) sharedSpecConstantsOrIds++;
    }

    let sharedNums = 0;
    for (const n of clNums) {
      if (claimNums.has(n)) sharedNums++;
    }

    let sharedStems = 0;
    for (const st of clStems) {
      if (claimStems.has(st)) sharedStems++;
    }

    const score = (isHeaderOnly ? 0 : 1) * (sharedSpecConstantsOrIds * 4 + sharedNums * 3 + sharedStems * 1.5);
    if (score > bestScore && (sharedSpecConstantsOrIds >= 1 || sharedNums >= 1 || sharedStems >= 3)) {
      bestScore = score;
      bestClause = cl;
    }
  }

  if (bestScore >= 4.5 && bestClause) {
    return { entailed: true, reason: 'dual_anchor_spec_entailed', matchedClause: bestClause, score: bestScore };
  }
  return { entailed: false, reason: 'unentailed_by_specification', matchedClause: null, score: bestScore };
}

export function evaluateDualAnchorAdvisoryEscalation(workspaceFiles, specificationText, reviewResult) {
  if (!reviewResult || reviewResult.verdict !== 'pass') {
    return { promote: false, promotedFindings: [] };
  }

  // Extract primary target function name from specification header so merely naming the function doesn't count as clause entailment
  const headerFnMatch = /\bImplement\s+`([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/.exec(specificationText);
  const primaryFnName = headerFnMatch ? headerFnMatch[1] : null;

  const candidates = [];
  for (const f of Array.isArray(reviewResult.findings) ? reviewResult.findings : []) {
    if (!f) continue;
    if (f.severity === 'advisory' || f.severity === 'minor' || f.actionable === false) {
      candidates.push({
        id: f.id ?? 'F1',
        file: f.file,
        line: f.line ?? 1,
        summary: String(f.summary ?? f.explanation ?? '').trim(),
      });
    }
  }

  for (const lim of Array.isArray(reviewResult.limitations) ? reviewResult.limitations : []) {
    const text = String(lim ?? '').trim();
    if (!text) continue;
    const pathMatch = /\b(src\/[A-Za-z0-9_./-]+\.mjs)\b/.exec(text);
    if (pathMatch) {
      candidates.push({
        id: `LIM_${candidates.length + 1}`,
        file: pathMatch[1],
        line: 1,
        summary: text,
      });
    }
  }

  const promotedFindings = [];
  for (const cand of candidates) {
    const srcAnchor = hasVerifiedSourceAnchor(workspaceFiles, cand.file, cand.summary);
    if (!srcAnchor.ok) continue;

    const specCheck = evaluateSpecEntailment(specificationText, cand.summary, primaryFnName);
    if (!specCheck.entailed) continue;

    promotedFindings.push({
      id: cand.id,
      severity: 'blocking',
      actionable: true,
      file: srcAnchor.file,
      line: cand.line,
      matchedSymbol: srcAnchor.matchedSymbol,
      matchedSpecClause: specCheck.matchedClause,
      diskAnchor: formatDiskAnchorFromMap(workspaceFiles, srcAnchor.file, cand.line, 6),
      summary: cand.summary,
    });
  }

  return {
    promote: promotedFindings.length > 0,
    promotedFindings,
  };
}
