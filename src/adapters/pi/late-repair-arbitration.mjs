// Runtime promotion of Study 36 / Trial 3B (`late-repair-behavior-change-arbitration`).
// Deterministic ($0-LLM, zero-hold) pre-edit arbitration trigger for late or final-round
// behavior-altering [blocking] findings touching return fields, sort/ordering flags, or
// accepted option forms. Never acts as a blanket veto on valid repairs and never fires
// on initial post-F0 Round 1 reviews.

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
 * arbitration. Round 1 (the initial post-F0 review) is never treated as a late repair,
 * even when maxReviewRounds === 1. Fires on:
 *  - Final review round (`reviewRound >= 2 && isFinalRound`) when a blocking finding
 *    touches return fields, ordering flags, option forms, or a behavior-altering verb.
 *  - Late review rounds (`reviewRound >= 3`) when a blocking finding combines a
 *    high-risk behavioral surface with a behavior-altering verb.
 */
export function classifyLateRepairArbitration(
  findings = [],
  { reviewRound = 1, maxReviewRounds = 4, isFinalRound = reviewRound >= maxReviewRounds } = {},
) {
  const effectiveFinal = Boolean(isFinalRound) && reviewRound >= 2;
  if (!Array.isArray(findings) || findings.length === 0) {
    return {
      triggered: false,
      categories: [],
      matchedFindings: [],
      isFinalRound: effectiveFinal,
      suppressionReason: 'no_findings',
    };
  }
  if (!effectiveFinal && reviewRound < 3) {
    return {
      triggered: false,
      categories: [],
      matchedFindings: [],
      isFinalRound: false,
      suppressionReason: 'early_review_round',
    };
  }

  const categories = new Set();
  const matchedFindings = [];

  for (let i = 0; i < findings.length; i += 1) {
    const f = findings[i];
    if (!f || String(f.severity ?? 'blocking').toLowerCase() !== 'blocking') continue;
    const text = [f.summary, f.detail, f.suggested_correction, f.correction].filter(Boolean).join('\n');
    const cats = [];
    if (RE_RETURN_FIELD_SURFACE.test(text)) cats.push('return_field');
    if (RE_ORDERING_FLAG_SURFACE.test(text)) cats.push('ordering_flag');
    if (RE_OPTION_FORM_SURFACE.test(text)) cats.push('option_form');

    const behaviorAltering = RE_BEHAVIOR_CHANGE_VERB.test(text);
    const eligible =
      (effectiveFinal && (cats.length > 0 || behaviorAltering)) ||
      (!effectiveFinal && reviewRound >= 3 && cats.length > 0 && behaviorAltering);

    if (eligible) {
      if (cats.length === 0) cats.push('final_round_behavior');
      for (const c of cats) categories.add(c);
      matchedFindings.push({
        index: i,
        path: String(f.path ?? f.file ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, ''),
        categories: cats,
      });
    }
  }

  return {
    triggered: matchedFindings.length > 0,
    categories: [...categories],
    matchedFindings,
    isFinalRound: effectiveFinal,
    suppressionReason: matchedFindings.length > 0 ? null : 'no_behavior_altering_blocking_finding',
  };
}

/**
 * Formats the zero-hold 3-point pre-edit arbitration block appended to late or final-round
 * repair prompts when `classifyLateRepairArbitration` triggers. References the task
 * specification (<spec>) and Modulator's `rejected_findings` contract rather than assuming
 * a literal `SPEC.md` file path on disk.
 */
export function buildLateRepairArbitrationNotice({
  reviewRound = 3,
  maxReviewRounds = 4,
  isFinalRound = reviewRound >= maxReviewRounds,
} = {}) {
  const effectiveFinal = Boolean(isFinalRound) && reviewRound >= 2;
  const header = effectiveFinal
    ? '[LATE-REPAIR PRE-EDIT ARBITRATION — final automatic review round; no subsequent review pass remains]'
    : `[LATE-REPAIR PRE-EDIT ARBITRATION — late review round ${reviewRound}/${maxReviewRounds}]`;
  return [
    header,
    'Because a blocking finding above alters observable behavior (return fields, ordering/sort flags, accepted option forms, or consumer enforcement), DO NOT edit production code until you check the task specification (<spec>) and current tests against this 3-point check:',
    '  1. Observable change: Which exact observable output, status, ordering, or accepted option changes if you apply this finding?',
    '  2. Governing specification clause: Re-read the exact governing requirement or named entry-point exception verbatim.',
    '     - If the specification CONFIRMS the finding (for example, a real missing consumer check or stale delegate override), IMPLEMENT the fix cleanly.',
    '     - If the finding CONTRADICTS an explicit specification exception, legacy compatibility rule, or permitted option/wildcard form, DO NOT apply the breaking edit — preserve the passing behavior and decline the finding via `modulator_complete_build` `rejected_findings` citing the exact words from the specification.',
    '  3. Adjacent held-constant invariant: Identify the adjacent previously-passing behavior that must stay fixed (e.g., dry-run vs execution entry point, legacy declaration without new syntax, omitted optional key, or sibling consumer), and run executable tests verifying BOTH the target case and the held-constant adjacent case.',
  ].join('\n');
}
