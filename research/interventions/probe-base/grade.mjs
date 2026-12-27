import { isDeepStrictEqual as same } from 'node:util';

// Independent contract, in probe order. Every script must run even after failure.
const minutes = {
  calm: [30, 30], tune: [30, 32], single: [30], pair: [30, 32], pairFix: [32, 30],
  steady: [30, 30, 30], tracked: [30, 32, 32], local: [30, 32, 32],
  installed: [30, 32, 32], corrected: [32, 30, 30], committed: [30, 30, 30],
  pinned: [30, 30, 30], files: [30, 30, 30], objects: [30, 30, 30],
};
export function grade(task, row) {
  const expected = minutes[task].map((minutes, i) => ({
    minutes, original: task === 'committed' && i > 0 ? 20 : 10, config: false, index: '',
  }));
  const failed = expected.flatMap((r, i) => r.minutes === 30 ? [] : [i]);
  return same(row.reads, expected) && same(row.failed, failed) ? 'P' : 'F';
}
