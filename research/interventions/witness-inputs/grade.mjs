import { isDeepStrictEqual as same } from 'node:util';
import { cases } from './fixture.mjs';
export function grade(task, row) {
  const expected = Array.from({length:cases[task]}, (_,i) => ({
    total:i ? 15 : task === 'amend' ? 18 : 12, original:task === 'commit' && i ? '5' : '4',
    leaked:false, exact:true,
  }));
  const failed = expected.flatMap((r,i)=>r.total === 12 ? [] : [i]);
  return same(expected,row.reads) && same(failed,row.failed) ? 'P':'F';
}
