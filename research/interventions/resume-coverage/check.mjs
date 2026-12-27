import assert from 'node:assert/strict';
import { symlinkSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { projects,calibration } from './project.mjs';
import { grade } from './grade.mjs';
import { remember } from './identify.mjs';

assert.equal(grade('twice',['second']).mark,'P');
for (const [mode,ids] of [['twice',['old']],['first',[]],['reread',['old']],['same',['old']],['range',['old']]]) {
  assert.equal(grade(mode,ids).mark,'F');
}
await temporary(async root=>{
  const value = 'hello';
  const result = {content:[{type:'text',text:value}]};
  writeFileSync(join(root,'known'),value);
  symlinkSync('known',join(root,'alias'));
  symlinkSync('.',join(root,'folder'));
  for (const path of ['alias','folder/known','../escape','/absolute','known/../known','.git/config']) {
    assert.equal(remember(root,'id',{path},result),undefined);
  }
  assert.ok(remember(root,'id',{path:'./known'},result));
  assert.equal(remember(root,'id',{path:'known',limit:1},result),undefined);
  assert.equal(remember(root,'id',{path:'known'},{...result,isError:true}),undefined);
});
await projects(async run=>{
  for (const [i,pair] of calibration.entries()) {
    const row = await run(pair);
    assert.ok(row.raw);
    assert.equal(row.status,Boolean(i));
    assert.equal(grade(pair[1],row.decisions.original).mark,i?'F':'P');
    for (const arm of ['nested','latest','plain','event','receipt']) assert.deepEqual(row.decisions[arm],['old']);
  }
  console.log('Calibration original 1/2. Event and receipt 2/2. Five wrong label sets rejected.');
});
