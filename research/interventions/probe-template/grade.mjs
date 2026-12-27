import { isDeepStrictEqual as same } from 'node:util';
import { fixtures } from './fixture.mjs';

// Grade from the receipts before looking at allocation or elapsed time.
export function grade(id, row) {
  const [, count, mode] = fixtures[id];
  const expected = Array.from({ length: count }, (_, i) => ({
    value: mode === 'red' ? 15 : i && mode === 'drift' ? 13 : 12,
    cached: '', diff: 'extra.json\nrate.json', residue: false,
  }));
  const failed = expected.flatMap((r, i) => r.value === 12 ? [] : [i]);
  return same(row.reads, expected) && same(row.failed, failed) ? 'P' : 'F';
}
