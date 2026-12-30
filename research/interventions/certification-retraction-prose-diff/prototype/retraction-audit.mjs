// $0-LLM Certification Retraction & Spec-Prose Diff for Isolated Reviewers (Study 3).
//
// Strictly ZERO builder holds / ZERO extra builder turns:
// - Persists rejected certification drafts (`rejectedDrafts[]`).
// - Computes `retractedClaims = union(rejectedDrafts.cases) \ acceptedCert.cases`.
// - Computes `unenumeratedSpecSignals` by scanning raw spec prose for high-signal clauses
//   missing from `acceptedCert.cases` (concurrent, ASGI, isolation, thread-safe, ContextVar,
//   re-export, public API, rollback, savepoint, override, generated, atomic).
// - Replaces `formatObligationEvidenceAuditBlock`'s linear `.slice(0, 8)` FIFO cap
//   (`src/junior-protocol.mjs:1101`) with a risk-ranked 8-slot block placing retracted claims,
//   unenumerated spec signals, and high-fan-in shared-test claims ahead of 1-to-1 rows.
//
// QuickJS-bundle safe: pure JS (zero filesystem/process/V8 runtime hooks).

export const HIGH_SIGNAL_SPEC_PATTERNS = [
  { signal: 'concurrent', re: /\bconcurrent(?:ly|cy)?\b/i },
  { signal: 'ASGI', re: /\bASGI\b/ },
  { signal: 'isolation', re: /\bisolat(?:ion|ed|e)\b/i },
  { signal: 'thread-safe', re: /\bthread[- ]safe(?:ty)?\b/i },
  { signal: 'ContextVar', re: /\bContextVar\b|\bAsyncLocalStorage\b/ },
  { signal: 're-export', re: /\bre-?export(?:ed|s|ing)?\b/i },
  { signal: 'public API', re: /\bpublic\s+(?:API|export|root|surface)\b/i },
  { signal: 'rollback', re: /\brollback\b/i },
  { signal: 'savepoint', re: /\bsavepoint\b/i },
  { signal: 'override', re: /\boverride(?:s|n)?\b/i },
  { signal: 'generated', re: /\bgenerated\s+(?:file|filename|manifest|artifact|output)\b/i },
];

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'must', 'should',
  'will', 'shall', 'have', 'been', 'only', 'also', 'each', 'all', 'any', 'not', 'are',
  'was', 'were', 'has', 'had', 'its', 'via', 'per', 'use', 'using', 'under', 'over',
]);

function normalizeId(x) {
  return String(x ?? '').trim().toUpperCase();
}

function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

function jaccardOverlap(aTokens, bTokens) {
  const a = new Set(aTokens);
  const b = new Set(bTokens);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / Math.min(a.size, b.size);
}

/**
 * Extract numbered/labeled spec requirements (`- R1: ...` or `### R11 ...`) from raw SPEC prose.
 */
export function parseSpecRequirements(specMarkdown) {
  const reqs = [];
  for (const rawLine of String(specMarkdown ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(/^(?:[-*]\s*|\#{2,4}\s*)?(R\d{1,2})\b[:\s-]+(.+)$/i);
    if (m) {
      reqs.push({
        id: normalizeId(m[1]),
        text: m[2].trim(),
      });
    }
  }
  return reqs;
}

/**
 * Compute claims that appeared in ANY rejected certification draft (`rejectedDrafts`)
 * but disappeared from the final `acceptedCert`, flagging whether the drop looks like
 * a genuine substantive retraction vs a benign duplicate/alias pruning.
 */
export function computeRetractedClaims({ rejectedDrafts = [], acceptedCert = { cases: [] } }) {
  const acceptedIds = new Set((acceptedCert.cases || []).map((c) => normalizeId(c.id)));
  const acceptedTexts = (acceptedCert.cases || []).map((c) => tokenize(`${c.id} ${c.label ?? ''} ${c.evidence ?? ''}`));

  const retracted = [];
  const seen = new Set();

  for (let dIdx = 0; dIdx < rejectedDrafts.length; dIdx += 1) {
    const draft = rejectedDrafts[dIdx];
    const reason = String(draft.rejectionReason ?? 'gate_rejected');
    for (const c of draft.cases || []) {
      const id = normalizeId(c.id);
      if (!id || seen.has(id) || acceptedIds.has(id)) continue;
      seen.add(id);

      const tok = tokenize(`${c.label ?? ''} ${c.evidence ?? ''}`);
      // Check if an accepted case covers essentially the exact same label/evidence (benign dedupe/alias)
      let maxSim = 0;
      let supersededBy = null;
      for (let i = 0; i < (acceptedCert.cases || []).length; i += 1) {
        const sim = jaccardOverlap(tok, acceptedTexts[i]);
        if (sim > maxSim) {
          maxSim = sim;
          supersededBy = normalizeId(acceptedCert.cases[i].id);
        }
      }
      const likelyDuplicate = Boolean(c.duplicateOf && acceptedIds.has(normalizeId(c.duplicateOf))) || maxSim >= 0.75;
      retracted.push({
        id,
        label: String(c.label ?? ''),
        evidence: String(c.evidence ?? ''),
        draftIndex: dIdx + 1,
        rejectionReason: reason,
        likelyDuplicate,
        supersededBy: likelyDuplicate ? (c.duplicateOf ? normalizeId(c.duplicateOf) : supersededBy) : null,
      });
    }
  }
  return retracted;
}

/**
 * Scan raw spec prose for high-signal requirement clauses whose ID and signal keywords
 * are NOT enumerated in `acceptedCert.cases`.
 */
export function computeUnenumeratedSpecSignals({ specMarkdown = '', acceptedCert = { cases: [] } }) {
  const reqs = parseSpecRequirements(specMarkdown);
  const acceptedIds = new Set((acceptedCert.cases || []).map((c) => normalizeId(c.id)));
  const acceptedCorpus = (acceptedCert.cases || [])
    .map((c) => `${c.id} ${c.label ?? ''} ${c.evidence ?? ''}`)
    .join('\n');

  const unenumerated = [];
  for (const req of reqs) {
    if (acceptedIds.has(req.id)) continue;
    const matchedSignals = HIGH_SIGNAL_SPEC_PATTERNS
      .filter((p) => p.re.test(req.text))
      .map((p) => p.signal);
    if (matchedSignals.length === 0) continue;

    // Check whether the accepted certification prose already explicitly mentions those signals for this area
    const reqKeywords = tokenize(req.text);
    const certTokens = new Set(tokenize(acceptedCorpus));
    const missingSignals = matchedSignals.filter((sig) => !new RegExp(`\\b${sig.replace(/[- ]/g, '[- ]')}\\b`, 'i').test(acceptedCorpus));
    const keywordOverlap = reqKeywords.filter((k) => certTokens.has(k)).length / Math.max(1, reqKeywords.length);

    if (missingSignals.length > 0 || keywordOverlap < 0.5) {
      unenumerated.push({
        id: req.id,
        signals: matchedSignals,
        clause: req.text,
      });
    }
  }
  return unenumerated;
}

/**
 * Stock obligation evidence audit block (faithful mirror of `src/junior-protocol.mjs:1101`
 * linear `.slice(0, 8)` FIFO cap — NEVER shows rejected drafts or unenumerated spec clauses).
 */
export function formatStockObligationAuditBlock({ acceptedCert = { cases: [] }, maxItems = 8 }) {
  const cases = Array.isArray(acceptedCert.cases) ? acceptedCert.cases : [];
  const shown = cases.slice(0, maxItems);
  const lines = [
    `[modulator: obligation-evidence-audit (showing ${shown.length}/${cases.length} certified claims)]`,
  ];
  for (const c of shown) {
    lines.push(`- ${c.id}: ${c.label} -> ${c.evidence}`);
  }
  if (cases.length > maxItems) {
    lines.push(`- ... (${cases.length - maxItems} additional claims truncated by FIFO cap)`);
  }
  return lines.join('\n');
}

/**
 * Upgraded `$0` Priority-Ranked Retraction & Spec-Prose Diff Audit Block for isolated reviewers.
 * Strictly ZERO builder turns — consumes the exact same 8-slot excerpt budget while putting
 * substantive retracted draft claims and unenumerated high-signal spec clauses at the TOP.
 */
export function formatRetractionProseAuditBlock({
  specMarkdown = '',
  rejectedDrafts = [],
  acceptedCert = { cases: [] },
  maxItems = 8,
}) {
  const retracted = computeRetractedClaims({ rejectedDrafts, acceptedCert });
  const unenumerated = computeUnenumeratedSpecSignals({ specMarkdown, acceptedCert });
  const cases = Array.isArray(acceptedCert.cases) ? acceptedCert.cases : [];

  // Count test-file fan-in so shared multi-claim test files rank above unique 1-to-1 files.
  const fileCounts = new Map();
  for (const c of cases) {
    const f = String(c.testFile ?? '').trim();
    if (f) fileCounts.set(f, (fileCounts.get(f) || 0) + 1);
  }

  const substantiveRetracted = retracted.filter((r) => !r.likelyDuplicate);
  const duplicateRetracted = retracted.filter((r) => r.likelyDuplicate);

  // Merge retracted + unenumerated by requirement ID so we never spam duplicate bullets.
  const prioritized = [];
  const seenIds = new Set();

  for (const r of substantiveRetracted) {
    seenIds.add(r.id);
    prioritized.push({
      priority: 1,
      line: `- [RETRACTED_FROM_DRAFT #${r.draftIndex}] ${r.id} (${r.label}) was present in rejected draft (${r.rejectionReason}) and DROPPED from final certification. Verify against the diff & SPEC.md whether ${r.id} is actually implemented and tested.`,
    });
  }

  for (const u of unenumerated) {
    if (seenIds.has(u.id)) continue;
    seenIds.add(u.id);
    prioritized.push({
      priority: 2,
      line: `- [UNENUMERATED_SPEC_SIGNAL: ${u.signals.join(', ')}] ${u.id}: "${u.clause}" is absent from final certification. Verify directly against the code diff.`,
    });
  }

  if (duplicateRetracted.length > 0 && substantiveRetracted.length === 0 && unenumerated.length === 0) {
    for (const d of duplicateRetracted) {
      prioritized.push({
        priority: 3,
        line: `- [BENIGN_DRAFT_PRUNE] ${d.id} (${d.label}) was pruned after draft #${d.draftIndex} as redundant with certified ${d.supersededBy}. Confirm ${d.supersededBy} satisfies the spec; do NOT request changes solely for duplicate cleanup.`,
      });
    }
  }

  // Fill remaining slots up to `maxItems` with highest-fan-in accepted claims first.
  const rankedAccepted = [...cases].sort((a, b) => {
    const fa = fileCounts.get(String(a.testFile ?? '')) || 0;
    const fb = fileCounts.get(String(b.testFile ?? '')) || 0;
    return fb - fa;
  });
  for (const c of rankedAccepted) {
    if (prioritized.length >= maxItems) break;
    const fan = fileCounts.get(String(c.testFile ?? '')) || 1;
    const tag = fan >= 3 ? `[SHARED_TEST x${fan}] ` : '';
    prioritized.push({
      priority: fan >= 3 ? 4 : 5,
      line: `- ${tag}${c.id}: ${c.label} -> ${c.evidence}`,
    });
  }

  const shown = prioritized.slice(0, maxItems);
  const header = `[modulator: obligation-retraction-prose-audit (certified=${cases.length}, retracted=${substantiveRetracted.length}, unenumerated_signals=${unenumerated.length}, showing ${shown.length} priority items)]`;
  return [header, ...shown.map((x) => x.line)].join('\n');
}
