// The warning for a finish that ended while checks were still open, shared by Pi and DSH.

/** Why the limits of the whole task stopped a refusal or a review. */
export const PARENT_LIMIT_REASONS = {
  cost_budget_exhausted: 'the spending limit for this task was reached',
  time_budget_exhausted: 'the time limit for this task was reached',
};

/** Whether the open checks of a finish also stop its second look and witness check, as they stop its review. */
export function stopsReviews(gaps = []) {
  return gaps.some(gap => gap.blocks_review || PARENT_LIMIT_REASONS[gap.reason]);
}

/**
 * Refusals are limited, so a finish can end while its checks are still open. Describe those checks
 * for the user. Two finishes with the same `key` left the same checks open on the same changes.
 * Returns null when every check says that it needs no warning (`blocks_review: false`).
 */
export function describeUnresolvedChecks(gaps, revision) {
  if (gaps.every(gap => gap.blocks_review === false)) return null;
  const why = PARENT_LIMIT_REASONS[gaps[0].reason] ?? 'the limit on refusing to finish was reached';
  return {
    message: [
      `Incomplete verification: the agent finished with unresolved checks because ${why}.`,
      ...gaps.map(gap => `- ${gap.rule_id}: ${gap.message}`),
    ].join('\n'),
    key: JSON.stringify([revision, gaps.map(gap => [gap.rule_id, gap.obligation_id])]),
  };
}
