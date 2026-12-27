import assert from 'node:assert/strict';
import { observe } from './fixture.mjs';
import { grade } from './grade.mjs';
import { project } from './project.mjs';

for (const task of ['first', 'extra']) {
  for (const arm of ['tracked','stock','project','base','both']) {
    const row = await observe(task, arm);
    const mark = grade(task, row);
    console.log(task, arm, mark, row.queries, row.hits);
    assert.equal(mark, task === 'extra' && arm === 'tracked' ? 'F' : 'P');
    assert.equal(row.queries, ['stock','base'].includes(arm) ? 14 : 4);
    if (mark === 'F') continue;
    for (const mutation of [{ total:12 }, { original:'5' }, { leaked:true }, { exact:false }]) {
      const bad = structuredClone(row);
      Object.assign(bad.reads[1], mutation);
      assert.equal(grade(task,bad),'F');
    }
    assert.equal(grade(task,{...row,failed:[]}), 'F');
    assert.equal(grade(task,{...row,reads:row.reads.slice(1)}), 'F');
  }
}
const header = 'true\n/dir\n' + 'a'.repeat(40) + '\n';
for (const ambiguous of [header + '\n', header.replace('true','false'), header.replace('/dir','/d\nir'), header.split('a')[0]]) {
  assert.equal(project('/dir', 1, () => ambiguous), undefined);
}
for (const invalid of ['?? ../outside\0', '?? invalid\uFFFD\0', 'R  new\0', '?? truncated']) {
  assert.throws(() => project('/dir', 1, (_,a) => a[0] === 'rev-parse' ? header : invalid));
}
