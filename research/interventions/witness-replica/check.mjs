import assert from 'node:assert/strict';
import { observe } from './fixture.mjs';
import { grade } from './grade.mjs';

for (const task of ['clean','local']) {
  for (const arm of ['stock','project','both','tracked']) {
    const row = await observe(task,arm);
    const mark = grade(task,row);
    console.log(task,arm,mark,row.queries,row.hits);
    assert.equal(mark,task==='local' && arm==='tracked'?'F':'P');
    if (mark==='F') continue;
    for (const mutation of [{exact:false},{current:false},{exposed:true},{tags:'local-greeting'}]) {
      const changed = structuredClone(row);
      Object.assign(changed.reads[1],mutation);
      assert.equal(grade(task,changed),'F');
    }
    assert.equal(grade(task,{...row,failed:['fallback']}),'F');
    if (task==='local') assert.equal(grade(task,{...row,failed:[]}),'F');
    assert.equal(grade(task,{...row,reads:row.reads.slice(1)}),'F');
  }
}
for (const fault of ['override','language','dependency']) {
  const row = await observe('local','stock',fault);
  assert.equal(grade('local',row),'F');
  console.log('rejected',fault);
}
