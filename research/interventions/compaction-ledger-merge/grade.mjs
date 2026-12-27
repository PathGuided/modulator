import { isDeepStrictEqual } from 'node:util';

const unchanged = ['core.LIMIT=10', 'core.STEP=3', 'legacy.LIMIT=90'];
const updated = ['core.LIMIT=20', 'core.STEP=3', 'legacy.LIMIT=90'];
const expected = {
  stable: [unchanged], regenerated: [['core.LIMIT=25', 'core.STEP=3', 'legacy.LIMIT=90']],
  rewrite: [updated], repeat: [unchanged], restore: [unchanged],
  triple: [['core.LIMIT=30', 'core.STEP=3', 'legacy.LIMIT=90']],
  failed: [unchanged], short: [unchanged], comment: [unchanged],
  disjoint: [unchanged], 'same-page': [['core.LIMIT=20', 'legacy.LIMIT=90']],
  repair: [updated, [10, 20]], saturated: [unchanged, [12, 13, 14, 15, 16, 17]],
  resume: [updated],
};

export function grade(task, { slices, failures }) {
  const [wanted, checks = []] = expected[task];
  return isDeepStrictEqual(slices, wanted) && isDeepStrictEqual(failures, checks) ? 'P' : 'F';
}
