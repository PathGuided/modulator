import assert from 'node:assert/strict';
import { arms } from './binding.mjs';
import { observe } from './fixture.mjs';
import { cal } from './cases.mjs';
import { grade } from './grade.mjs';

for (const [id,o] of Object.entries(cal)) {
  const marks=[];
  for (const arm of arms) {
    const row=await observe(o,arm);
    const mark=grade(o,row);
    marks.push(mark);
    assert.equal(mark,arm==='stock' && id==='fresh'?'F':'P');
    if (mark==='F') continue;
    for (const key of ['edited','same','status','intact','startup','child']) assert.equal(grade(o,{...row,[key]:false}),'F');
    assert.equal(grade({dirty:true},row),'F');
    assert.equal(grade({fallback:true},row),'F');
  }
  console.log(id,marks.join(''));
}
