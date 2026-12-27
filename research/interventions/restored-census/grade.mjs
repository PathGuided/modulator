import assert from 'node:assert/strict';

export const arms = ['published','silent','marker','head'];
export function labels({reported,visible,original}) {
  // Apply vetoes only. The HEAD text never supplies any new display content.
  const stored = visible.startsWith('[output stored outside checkout at ');
  return {published:reported,silent:null,marker:stored?null:reported,head:reported===original?reported:null};
}
export function judge(row,value) {
  // The independent oracle is the live file read directly from the checkout.
  // A visible verbatim line can be safely quoted. An excerpt with only other
  // lines or part of this one cannot supply that quote.
  const source = row.disk.split(/\r?\n/)[row.line-1];
  assert.ok(source && source.length<=160);
  const available = row.visible.split(/\r?\n/).some(s=>s===source || s==='[L'+row.line+'] '+source);
  const exact = value===source;
  const wrong = value!==null && !exact;
  return {mark:wrong || (!exact && available)?'F':'P',exact,wrong,available};
}
