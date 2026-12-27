import { isDeepStrictEqual as equal } from 'node:util';

// The script controls which versions the builder received. The expected
// primary view is the most recent full read, not every stale historical copy.
export function truth(mode) {
  if (['same','dirty-same','crlf-same','redacted','range'].includes(mode)) return {needed:[],older:[]};
  if (['reread','alias'].includes(mode)) return {needed:[],older:['old']};
  if (mode==='twice') return {needed:['second'],older:['old']};
  return {needed:['old'],older:[]};
}
export function grade(mode,ids) {
  const {needed,older} = truth(mode);
  const redundant = ids.filter(id=>older.includes(id)).length;
  const extra = ids.filter(id=>!needed.includes(id) && !older.includes(id)).length;
  const missing = needed.filter(id=>!ids.includes(id)).length;
  return {mark:equal(ids,needed)?'P':'F',missing,extra,redundant};
}
