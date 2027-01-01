// Prototype for Study 36 / Trial 3B (`late-repair-behavior-change-arbitration`)
// Deterministic ($0) pre-edit arbitration trigger for final-round / behavior-altering
// [blocking] findings touching return fields, sort/ordering flags, or accepted option forms.
// Never acts as a blanket veto on valid F0 repairs; verifies against SPEC.md and adjacent invariants.

const RE_RETURN_FIELD_SURFACE =
  /\b(?:return\w*|null|none|partial|report|payload|dry[- ]?run|preview|observation|field|emit|status|degraded|entry[- ]?point)\b/i;

const RE_ORDERING_FLAG_SURFACE =
  /\b(?:sort|order\w*|desc\w*|asc\w*|tie[- ]?break|comparator|unique\w*|index\s+flag|flag\w*|direction|key\s+order)\b/i;

const RE_OPTION_FORM_SURFACE =
  /\b(?:option\w*|wildcard|accept\w*|reject\w*|tighten\w*|strict\w*|optional|required|reason|allow\w*|forbid\w*|scope|mode\b|note\b)\b/i;

const RE_BEHAVIOR_CHANGE_VERB =
  /\b(?:align|unify|copy|replace|change|tighten|reject|require|enforce|emit|return|override|propagate|bypass|drop|alter|mutate|normalize)\b/i;

/**
 * Deterministically classifies whether a review round warrants pre-edit behavior-change
 * arbitration. Prioritizes late/final review rounds (`isFinalRound` or `reviewRound >= 3`)
 * where no subsequent reviewer pass remains, and only triggers on behavior-altering
 * blocking findings touching return fields, sort/ordering flags, or accepted option forms
 * (or high-risk final-round behavioral changes).
 */
export function classifyLateRepairArbitration(
  findings = [],
  { reviewRound = 1, maxReviewRounds = 3, isFinalRound = reviewRound >= maxReviewRounds } = {},
) {
  if (!Array.isArray(findings) || findings.length === 0) {
    return { triggered: false, categories: [], matchedFindings: [] };
  }
  const categories = new Set();
  const matchedFindings = [];

  for (let i = 0; i < findings.length; i += 1) {
    const f = findings[i];
    if (!f || String(f.severity ?? 'blocking').toLowerCase() !== 'blocking') continue;
    const text = [f.summary, f.detail, f.correction].filter(Boolean).join('\n');
    const cats = [];
    if (RE_RETURN_FIELD_SURFACE.test(text)) cats.push('return_field');
    if (RE_ORDERING_FLAG_SURFACE.test(text)) cats.push('ordering_flag');
    if (RE_OPTION_FORM_SURFACE.test(text)) cats.push('option_form');

    // Require either final round + behavioral surface/verb OR explicit high-risk behavioral surface
    const behaviorAltering = RE_BEHAVIOR_CHANGE_VERB.test(text);
    const eligible =
      (isFinalRound && (cats.length > 0 || behaviorAltering)) ||
      (!isFinalRound && reviewRound >= 3 && cats.length > 0 && behaviorAltering);

    if (eligible) {
      if (cats.length === 0) cats.push('final_round_behavior');
      for (const c of cats) categories.add(c);
      matchedFindings.push({ index: i, path: f.path ?? f.file ?? '', categories: cats });
    }
  }

  return {
    triggered: matchedFindings.length > 0,
    categories: [...categories],
    matchedFindings,
  };
}

export function formatStockLateRepairPrompt(findings = [], summary = '', { reviewRound = 3, maxReviewRounds = 3 } = {}) {
  const lines = [
    `Independent code review (Round ${reviewRound}/${maxReviewRounds}) reported blocking issues on the current workspace. Resolve every blocking issue, preserve existing passing behavior, and verify with the project test suite before finishing.`,
    '',
  ];
  if (summary) lines.push(`Review summary: ${summary}`, '');
  for (let i = 0; i < findings.length; i += 1) {
    const f = findings[i];
    lines.push(`${i + 1}. [blocking] ${f.path}: ${f.summary}`);
    if (f.detail) lines.push(`   Detail: ${f.detail}`);
    if (f.correction) lines.push(`   Requested fix: ${f.correction}`);
  }
  return lines.join('\n');
}

export function formatArbitratedLateRepairPrompt(
  findings = [],
  summary = '',
  { reviewRound = 3, maxReviewRounds = 3, isFinalRound = reviewRound >= maxReviewRounds } = {},
) {
  const base = formatStockLateRepairPrompt(findings, summary, { reviewRound, maxReviewRounds });
  const cls = classifyLateRepairArbitration(findings, { reviewRound, maxReviewRounds, isFinalRound });
  if (!cls.triggered) {
    return { prompt: base, triggered: false, categories: [], matchedFindings: [] };
  }

  const arbitrationBlock = [
    '',
    '[LATE-REPAIR PRE-EDIT ARBITRATION — final review pass; no subsequent reviewer pass remains]',
    'Because this blocking finding alters observable behavior (return fields, ordering/sort flags, accepted option forms, or consumer enforcement), DO NOT edit production code until you inspect `SPEC.md` and the current tests and complete this 3-point check:',
    '  1. Observable change: Which exact observable output, status, ordering, or accepted option changes if you apply this finding?',
    '  2. Governing SPEC clause: Read `SPEC.md` verbatim and cite the exact clause or named entry-point exception that governs this behavior.',
    '     - If `SPEC.md` CONFIRMS the finding (for example, a real missing consumer check or stale delegate override), IMPLEMENT the fix cleanly.',
    '     - If the finding CONTRADICTS an explicit `SPEC.md` exception, legacy compatibility rule, or permitted option/wildcard form, DO NOT apply the breaking edit — preserve the passing behavior and briefly explain the governing `SPEC.md` clause in your final response.',
    '  3. Adjacent held-constant invariant: Identify the adjacent previously-passing behavior that must stay fixed (e.g., dry-run vs execution entry point, legacy input without new syntax, omitted optional key, or sibling consumer). After any edit (or when declining), run executable tests verifying BOTH the target case and the held-constant adjacent case.',
  ].join('\n');

  return {
    prompt: `${base}\n${arbitrationBlock}`,
    triggered: true,
    categories: cls.categories,
    matchedFindings: cls.matchedFindings,
  };
}

/**
 * $0 pre-edit guard helper: if the builder attempts to edit/write a production file
 * before having read `SPEC.md` during an arbitrated late repair, emit one concise
 * reminder pointing to `SPEC.md` (max 1 reminder, never blocks valid repairs after SPEC read).
 */
export function buildPreEditSpecReminder(filePath) {
  return `[late-repair-arbitration] Before modifying production file \`${filePath}\` on a final-round behavior-changing finding, read \`SPEC.md\` verbatim to verify (1) which observable output/order/option changes, (2) whether an explicit spec clause confirms or contradicts the finding, and (3) which adjacent passing behavior must stay fixed.`;
}
