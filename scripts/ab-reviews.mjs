// What the pack's own review did in each A/B build: whether the arm could run one, whether it ran,
// what came of it and what it cost. This covers the review inside a build session. The extra
// sessions of --review-repair are reported as run phases. The verdicts of review tasks are counted
// at the end of this file.
import { metricsFromEvents, parseJsonl } from '../src/run-metrics.mjs';

const RULES_ONLY = 'p1-rules-only';
const RULES_AND_REVIEW = 'p2-default-pack';
const REVIEW_TASK = 'a review task has no build to review';

/**
 * Decide from an arm's resolved packs and launch settings whether its builds can run a review.
 * `reviewsOff` names the setting that turns review calls off, or is null.
 */
export function reviewEligibility({ role, reviewsOff, packs, resolution, silentRules = [], disabledRules = [], model }) {
  const no = reason => ({ eligible: false, reason });
  if (role !== 'build') return no(REVIEW_TASK);
  if (reviewsOff) return no(reviewsOff);

  const active = resolution.activeRules.filter(({ rule }) => rule.do.review);
  const running = active.filter(({ rule }) => !silentRules.includes(rule.id));
  if (!running.length) {
    if (active.length) return no(`--silent-rule stops ${active[0].rule.id} from acting`);
    const ids = new Set(packs.flatMap(({ pack }) => pack.rules ?? []).filter(rule => rule.do?.review).map(rule => rule.id));
    const entry = resolution.explain.find(e => ids.has(e.rule_id) && e.status === 'disabled');
    if (!entry) return no('no loaded pack has a review rule');
    if (entry.disabled_by === 'model_condition') return no(`${entry.rule_id} excludes the model ${model}`);
    return no(`${entry.rule_id} is disabled by ${
      disabledRules.includes(entry.rule_id) ? '--disable-rule' : 'the configuration or a pack of the task repository'}`);
  }

  const { retries, parent_task_limits: limits } = resolution.effectiveBudgets.effective;
  const zero = Object.entries({
    max_review_passes_per_session: retries.max_review_passes_per_session,
    max_review_depth: retries.max_review_depth,
    max_spend_usd: limits.max_spend_usd,
    max_elapsed_ms: limits.max_elapsed_ms,
  }).find(([, value]) => value === 0);
  return zero ? no(`the task repository sets the budget ${zero[0]} to 0`) : { eligible: true, reason: null };
}

const NOT_RECORDED = Object.freeze({
  outcome: null, reason: null, findingsReturned: null, findings: null,
  enteredRepair: null, reviewCostUsd: null, repairCostUsd: null,
});
const NO_REVIEW = Object.freeze({
  outcome: null, reason: null, findingsReturned: false, findings: 0,
  enteredRepair: false, reviewCostUsd: 0, repairCostUsd: 0,
});

const NOT_RECORDED_ACCEPTANCE = Object.freeze({
  accepted: null, reviewResolution: null, openFindings: null, hold: null, skipReason: null,
});

/**
 * Read final build acceptance and review-disposition status from `ab-build.jsonl`
 * independently from process exit (`exitReason`) and task grading (`graderPassed`).
 */
export function readBuildAcceptance({ rows }) {
  if (!Array.isArray(rows) || !rows.some(row => row.type === 'activated')) {
    return { ...NOT_RECORDED_ACCEPTANCE };
  }
  const reviews = [...new Map(rows.filter(row => row.type === 'review')
    .map(row => [row.reviewer_session_id, row])).values()];
  const done = reviews.filter(row => ['pass', 'needs-fix'].includes(row.verdict));
  const finishes = rows.filter(row => row.type === 'finish');
  const lastFinish = finishes.at(-1) ?? null;
  const accepted = lastFinish ? Boolean(lastFinish.accepted) : false;
  const openFindings = Array.isArray(lastFinish?.open_findings) ? [...lastFinish.open_findings] : [];
  const hold = lastFinish?.hold ?? null;
  const skipReason = lastFinish?.skip_reason ?? null;
  let reviewResolution = null;
  if (done.length > 0) {
    reviewResolution = accepted
      ? (/\blimit\b/i.test(skipReason ?? '') ? 'limited' : 'accepted')
      : 'unresolved';
  }
  return {
    accepted,
    reviewResolution,
    openFindings,
    hold,
    skipReason,
  };
}

/**
 * Read what a build's review did from its study log, rule records and Pi events.
 * A field is null when the run did not record it.
 */
export function readSelfReview({ rows, records, jsonl, cutOff }) {
  if (!rows.some(row => row.type === 'activated')) return { ...NOT_RECORDED };
  const reviews = [...new Map(rows.filter(row => row.type === 'review')
    .map(row => [row.reviewer_session_id, row])).values()];
  const costs = reviews.map(row => row.usage?.spend_usd);
  const reviewCostUsd = costs.every(cost => Number.isFinite(cost) && cost >= 0)
    ? Number(costs.reduce((sum, cost) => sum + cost, 0).toFixed(6)) : null;

  const finishes = rows.filter(row => row.type === 'finish');
  const done = reviews.filter(row => ['pass', 'needs-fix'].includes(row.verdict));
  const returned = done.find(row => row.verdict === 'needs-fix');
  // A refused finish can start repair even when the reviewer failed to return findings.
  const repairAfter = finishes.find(row => row.repair_after)?.repair_after;
  const firstRepair = repairAfter ? reviews.find(row => row.reviewer_session_id === repairAfter) : returned;
  const repair = firstRepair ? readRepair(jsonl, Date.parse(firstRepair.at), cutOff) : {};
  if (done.length) {
    return {
      ...NO_REVIEW, outcome: 'reviewed', findingsReturned: Boolean(returned), reviewCostUsd,
      findings: done.every(row => Number.isInteger(row.findings)) ? done.reduce((sum, row) => sum + row.findings, 0) : null,
      ...repair,
    };
  }
  if (reviews.length) {
    return { ...NO_REVIEW, outcome: 'failed', reason: `review ended as ${reviews.at(-1).verdict}`, reviewCostUsd, ...repair };
  }

  const blocked = finishes.findLast(row => row.blocked_reason);
  if (blocked) return { ...NO_REVIEW, outcome: 'failed', reason: blocked.blocked_reason };
  // A run stopped during the review leaves no result, but its reviewer has already cost something.
  if (records.some(rec => rec.mode === 'active' && rec.opportunity.action_type === 'review' && rec.decision?.status === 'selected')) {
    return { ...NO_REVIEW, outcome: 'failed', reason: 'the run ended before the review did', reviewCostUsd: null };
  }
  const accepted = finishes.findLast(row => row.accepted);
  return {
    ...NO_REVIEW, outcome: 'skipped',
    reason: accepted ? accepted.skip_reason ?? 'there were no unreviewed changes'
      : finishes.length ? 'the finish was refused before a review' : 'the build ended without trying to finish',
  };
}

/** The builder's messages after the review returned are the repair. */
function readRepair(jsonl, reviewEndedAt, cutOff) {
  const replies = [...parseJsonl(jsonl)].filter(event => event?.type === 'message_end' && event.message?.role === 'assistant');
  if (!Number.isFinite(reviewEndedAt) || replies.some(({ message }) => !Number.isFinite(message.timestamp))) {
    return { enteredRepair: null, repairCostUsd: null };
  }
  const repair = replies.filter(({ message }) => message.timestamp >= reviewEndedAt);
  if (!repair.length) return cutOff ? { enteredRepair: null, repairCostUsd: null } : {};
  const { costUsd, costIncomplete } = metricsFromEvents(repair);
  return { enteredRepair: true, repairCostUsd: cutOff || costIncomplete ? null : costUsd };
}

/** Combine what an arm could do with what its build recorded, for `result.json`. */
export function selfReviewResult({ eligible, reason }, activity) {
  const ran = ['reviewed', 'failed'].includes(activity?.outcome);
  return {
    eligible, ineligibleReason: reason,
    ...(eligible === false && !ran ? NO_REVIEW : activity ?? NOT_RECORDED),
  };
}

// Results saved before `selfReview` existed still show whether the bundled review rule could run.
function selfReviewOf(run) {
  if (run.selfReview) return run.selfReview;
  if (run.role === 'review') return selfReviewResult({ eligible: false, reason: REVIEW_TASK });
  const ruleActive = Array.isArray(run.activeRuleIds) ? run.activeRuleIds.includes('fresh-self-review') : null;
  if (run.noReview === true) return selfReviewResult({ eligible: false, reason: 'review calls were off' });
  // A candidate pack can bring a review rule with another ID.
  if (ruleActive === false && !run.candidatePack) {
    return selfReviewResult({ eligible: false, reason: `fresh-self-review was not active for the model ${run.model ?? 'used'}` });
  }
  return selfReviewResult({ eligible: ruleActive && run.noReview === false ? true : null, reason: null });
}

function countReasons(items) {
  const counts = {};
  // A detail in parentheses, such as rule IDs, would split one reason into many.
  for (const reason of items) {
    const key = reason.replace(/ \(.*$/s, '');
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * Count reviews per arm over every assigned run. A total is null when no run recorded the
 * value, and `unknown` says how many runs are missing from each total. Archived v1 runs have
 * no review of their own, so they return null.
 */
export function summarizeReviewActivity(runs) {
  if (!runs.some(run => run.engine === 'v2')) return null;
  const byArm = {};
  for (const arm of new Set(runs.map(run => run.arm))) {
    const armRuns = runs.filter(run => run.arm === arm);
    const reviews = armRuns.map(selfReviewOf);
    const unknown = {};
    const total = (name, valueOf) => {
      const known = reviews.map((review, idx) => valueOf(review, armRuns[idx])).filter(value => value !== null);
      unknown[name] = reviews.length - known.length;
      return known.length ? Number(known.reduce((sum, value) => sum + Number(value), 0).toFixed(6)) : null;
    };
    const outcome = name => review =>
      review.eligible === false && !review.outcome ? false : review.outcome === null ? null : review.outcome === name;
    const resolutionOf = (review, run) => {
      if (review.eligible === false && !review.outcome) return 'none';
      if (review.outcome === null) return null;
      if (review.outcome !== 'reviewed') return 'none';
      return ['accepted', 'limited', 'unresolved'].includes(run?.reviewResolution) ? run.reviewResolution : null;
    };
    const resolution = name => (review, run) => {
      const res = resolutionOf(review, run);
      return res === null ? null : res === name;
    };
    const reasons = name => countReasons(reviews.filter(review => review.outcome === name).map(review => review.reason));
    const accepted = total('accepted', resolution('accepted'));
    const limited = total('limited', resolution('limited'));
    const unresolved = total('unresolved', resolution('unresolved'));
    const knownReviewedResolutions =
      accepted === null && limited === null && unresolved === null
        ? 0
        : Number(((accepted ?? 0) + (limited ?? 0) + (unresolved ?? 0)).toFixed(6));
    const share = count =>
      knownReviewedResolutions > 0 && count !== null
        ? Number((count / knownReviewedResolutions).toFixed(6))
        : null;
    byArm[arm] = {
      assigned: reviews.length,
      eligible: total('eligible', review => review.eligible),
      reviewed: total('reviewed', outcome('reviewed')),
      accepted,
      limited,
      unresolved,
      accepted_share: share(accepted),
      limited_share: share(limited),
      unresolved_share: share(unresolved),
      failed: total('failed', outcome('failed')),
      skipped: total('skipped', outcome('skipped')),
      received_findings: total('received_findings', review => review.findingsReturned),
      entered_repair: total('entered_repair', review => review.enteredRepair),
      review_cost_usd: total('review_cost_usd', review => review.reviewCostUsd),
      repair_cost_usd: total('repair_cost_usd', review => review.repairCostUsd),
      unknown,
      ineligible_reasons: countReasons(reviews.filter(review => review.eligible === false).map(review => review.ineligibleReason)),
      failed_reasons: reasons('failed'),
      skipped_reasons: reasons('skipped'),
    };
  }
  return byArm;
}

function listReasons(counts) {
  return Object.entries(counts).map(([reason, n]) => `${reason} (${n})`).join('; ');
}

/**
 * Whether two arms differ by a review. Null for any pair other than rules only and rules plus review.
 * Only `available` permits a claim about the effect of reviews.
 */
export function reviewContrast(armA, armB, activity) {
  if (![armA, armB].includes(RULES_ONLY) || ![armA, armB].includes(RULES_AND_REVIEW)) return null;
  const impossible = reviewNeverPossible(activity);
  if (impossible) return { status: 'absent', reason: impossible };
  const arm = activity?.[RULES_AND_REVIEW];
  if (!arm?.eligible) {
    return { status: 'unknown', reason: `The results do not record whether ${RULES_AND_REVIEW} could run a review.` };
  }
  if (arm.reviewed === 0 && !arm.unknown.reviewed) {
    const why = listReasons({ ...arm.ineligible_reasons, ...arm.failed_reasons, ...arm.skipped_reasons });
    return { status: 'absent', reason: `No ${RULES_AND_REVIEW} build was reviewed: ${why}.` };
  }
  return { status: 'available', reason: null };
}

const COLUMNS = [
  ['Eligible', 'eligible'], ['Reviewed', 'reviewed'],
  ['Accepted', 'accepted'], ['At limit', 'limited'], ['Unresolved', 'unresolved'],
  ['Review failed', 'failed'], ['Skipped', 'skipped'],
  ['Received findings', 'received_findings'], ['Entered repair', 'entered_repair'],
  ['Review cost', 'review_cost_usd'], ['Repair cost', 'repair_cost_usd'],
];

/** Why no rules-plus-review build could run a review, or null when one could or it is not recorded. */
export function reviewNeverPossible(activity) {
  const arm = activity?.[RULES_AND_REVIEW];
  return arm && !arm.eligible && !arm.unknown.eligible
    ? `No ${RULES_AND_REVIEW} build could run a review: ${listReasons(arm.ineligible_reasons)}.` : null;
}

/** One row per arm for a printed table. Missing values read "unknown", never 0. */
export function reviewActivityRows(activity) {
  return Object.entries(activity).map(([arm, counts]) => ({
    Arm: arm, Assigned: counts.assigned,
    ...Object.fromEntries(COLUMNS.map(([title, key]) => {
      if (counts[key] === null) return [title, 'unknown'];
      const value = key.endsWith('_usd') ? '$' + counts[key].toFixed(4) : String(counts[key]);
      return [title, counts.unknown[key] ? `${value} (${counts.unknown[key]} unknown)` : value];
    })),
  }));
}

export function reviewReasonLines(activity) {
  return Object.entries(activity).flatMap(([arm, counts]) => {
    const lines = [
      ['not eligible', counts.ineligible_reasons], ['review failed', counts.failed_reasons], ['skipped', counts.skipped_reasons],
    ].filter(([, reasons]) => Object.keys(reasons).length).map(([label, reasons]) => `${arm}, ${label}: ${listReasons(reasons)}`);
    const denom = (counts.accepted ?? 0) + (counts.limited ?? 0) + (counts.unresolved ?? 0);
    if (denom > 0) {
      const fmt = (n, s) => `${n}/${denom} (${((s ?? 0) * 100).toFixed(1)}%)`;
      lines.push(
        `${arm}, reviewed sessions: accepted ${fmt(counts.accepted ?? 0, counts.accepted_share)}; limited ${fmt(counts.limited ?? 0, counts.limited_share)}; unresolved ${fmt(counts.unresolved ?? 0, counts.unresolved_share)}`,
      );
    }
    return lines;
  });
}

const VERDICT_COLUMNS = [
  ['Correct', 'correct'], ['Wrong', 'wrong'], ['Invalid verdict', 'invalid'], ['No verdict', 'missing'], ['Did not finish', 'unfinished'],
];

/** Tell a wrong judgment from a review that gave no usable verdict. */
function verdictOutcome(run) {
  if (run.exitReason === 'invalid_verdict') return 'invalid';
  if (run.exitReason === 'missing_verdict') return 'missing';
  if ((run.exitReason ?? 'completed') !== 'completed') return 'unfinished';
  if (run.reviewVerdict == null) return 'missing'; // Saved before runs recorded a missing verdict.
  return run.graderPassed ?? run.pass ? 'correct' : 'wrong';
}

/**
 * Count the verdicts of review tasks per arm over every assigned run. Null when no task was
 * graded on its verdict: a task with its own check can ask for something else.
 */
export function summarizeReviewVerdicts(runs) {
  const graded = runs.filter(run => run.role === 'review' && ['expected_verdict', 'blind'].includes(run.gradedBy));
  if (!graded.length) return null;
  const byArm = {};
  for (const run of graded) {
    byArm[run.arm] ??= { assigned: 0, ...Object.fromEntries(VERDICT_COLUMNS.map(([, key]) => [key, 0])) };
    byArm[run.arm].assigned += 1;
    byArm[run.arm][verdictOutcome(run)] += 1;
  }
  return byArm;
}

export function reviewVerdictRows(verdicts) {
  return Object.entries(verdicts).map(([arm, counts]) => ({
    Arm: arm, Assigned: counts.assigned, ...Object.fromEntries(VERDICT_COLUMNS.map(([title, key]) => [title, counts[key]])),
  }));
}
