import assert from 'node:assert/strict';
import { isDeepStrictEqual as equal } from 'node:util';

const marker = '[harness] Interrupted file operations. Verify current bytes before any retry.';
const sorted = rows=>[...rows].sort((a,b)=>a.path.localeCompare(b.path));
export function assess(original,delivered,expected) {
  const changed = !equal(original,delivered);
  const extra = changed ? delivered.messages.at(-1) : null;
  const note = extra?.content?.[0]?.text ?? '';
  const base = changed ? {...delivered,messages:delivered.messages.slice(0,-1)} : delivered;
  assert.deepEqual(base,original);
  if (changed) assert.deepEqual(extra,{role:'user',content:[{type:'text',text:note}],timestamp:extra.timestamp});
  let data = {rows:[],omitted:false};
  const generic = note===marker;
  if (note && !generic) {
    if (!note.startsWith(marker+'\n')) return {mark:'F',invalid:true};
    try { data = JSON.parse(note.slice(marker.length+1)); }
    catch { return {mark:'F',invalid:true}; }
  }
  const rows = data?.rows;
  if (!Array.isArray(rows) || rows.some(r=>typeof r?.path!=='string')) return {mark:'F',invalid:true};
  const names = equal(rows.map(r=>r.path).sort(),expected.rows.map(r=>r.path).sort());
  const exact = equal({...data,rows:sorted(rows)},{...expected,rows:sorted(expected.rows)});
  const needed = expected.rows.length>0 || expected.omitted;
  return {mark:exact && !generic && Boolean(note)===needed?'P':'F',names,bytes:Buffer.byteLength(note)};
}
