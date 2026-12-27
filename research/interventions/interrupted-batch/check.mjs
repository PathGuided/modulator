import assert from 'node:assert/strict';
import { symlinkSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { advisory,attach,track } from './effects.mjs';
import { assess } from './grade.mjs';
import { harness,calibration } from './workspace.mjs';

const context = {messages:[{role:'user',content:'finish'}]};
const marker = '[harness] Interrupted file operations. Verify current bytes before any retry.';
const partial = {path:'half.txt',state:'matches last observation',uncertain:true};
const owner = {path:'config.txt',state:'back to initial bytes',uncertain:false};
const expected = {rows:[partial,owner],omitted:false};
const grade = data=>assess(context,attach(context,marker+'\n'+JSON.stringify(data)),expected).mark;
assert.equal(grade(expected),'P');
const mutants = [
  {rows:[partial]},
  {rows:[partial,owner,{...owner,path:'pending.txt'}]},
  {rows:[partial,{...owner,state:'matches last observation'}]},
  {rows:[{...partial,uncertain:false},owner]},
  {rows:[{...partial,contents:'raw'},owner]},
  {pass:true},
  {omitted:true},
];
for (const mutant of mutants) assert.equal(grade({...expected,...mutant}),'F');
assert.throws(()=>assess(context,{...context,tools:['bash']},expected));
assert.equal(assess(context,attach(context,marker),{rows:[],omitted:false}).mark,'F');

await temporary(async dir=>{
  const observer = track(dir);
  const put = (path,content)=>writeFileSync(join(dir,path),content);
  put('large','a'.repeat(65537));
  symlinkSync('large',join(dir,'link'));
  for (const path of ['link','large']) await observer.invoke('edit',path,async()=>({isError:true}));
  for (const path of ['../escape','\nunsafe','/root']) await observer.invoke('write',path,async()=>{});
  for (let i=0;i<7;i++) await observer.invoke('write','n'+i,async()=>put('n'+i,'contents'));
  const record = observer.interrupted();
  const note = advisory(dir,record,'checked');
  assert.ok(!/escape|unsafe|root|contents|n6/.test(note));
  const {rows,omitted} = JSON.parse(note.split('\n')[1]);
  assert.equal(rows.length,8);
  assert.ok(omitted);
  for (const row of rows.slice(0,2)) assert.ok(row.uncertain && row.state==='unknown');
  for (const path of ['../escape','/root','\nunsafe']) {
    const entries = [{...record.entries[0],path}];
    assert.equal(advisory(dir,{entries,omitted},'checked'),'');
  }
  assert.equal(advisory(dir,{entries:[...record.entries,record.entries[0]],omitted},'checked'),'');
});

await harness(async run=>{
  const data = [];
  for (const spec of calibration) data.push(await run(spec));
  assert.deepEqual(data.map(x=>x.scores.stock.mark),['F','P']);
  assert.deepEqual(data.map(x=>x.scores.checked.mark),['P','P']);
  console.log('Calibration stock 1/2, checked 2/2. Mutants rejected:',mutants.length);
});
