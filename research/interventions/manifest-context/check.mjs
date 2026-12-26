import assert from 'node:assert/strict';
import { tasks,prompt,history } from '../manifest-actions/manifest.mjs';
import { context,select,collect } from './sections.mjs';
import { mkdtempSync,rmSync,rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const task of tasks) {
  const {before}=history(task);
  const raw=prompt(task,'merge').split('\n');
  assert.equal(raw.length,5);
  for (const arm of ['full','scent','random']) {
    const {text,fields}=context(task,arm);
    const lines=text.split('\n');
    assert.deepEqual(lines.slice(0,2),raw.slice(0,2));
    assert.deepEqual(lines.slice(-2),raw.slice(-2));
    assert.equal(fields.length,arm==='full'?Object.keys(before).length:2);
    assert.deepEqual(JSON.parse(lines[3]),Object.fromEntries(fields.map(k=>[k,before[k]])));
    assert.deepEqual(context(task,arm),{text,fields});
  }
}
const data={files:['a'],scripts:{start:'node'},exports:{},license:'MIT'};
assert.deepEqual(Object.keys(select('scripts and files',data,'scent',30)).sort(),['files','scripts']);
assert.deepEqual(select('scripts and files',data,'random',30),select('license',data,'random',30));
console.log('Verified field projection, deterministic selection and shared instructions.');

const dir=mkdtempSync(join(tmpdir(),'manifest-check-'));
try {
  for (const arm of ['full','scent','random']) {
    const job={arm,task:'ea65d69',model:'offline',repeat:1};
    const run=text=>collect(job,dir,async (_,message)=>{
      assert.equal(message,context(job.task,arm).text);
      return {call:{usd:0},text};
    });
    const {after}=history(job.task);
    const correct=await run(JSON.stringify({merge:{files:after.files}}));
    assert.equal(correct.mark,'P');
    assert.equal(correct.arm,arm);
    assert.equal((await run('{"merge":{"files":["packs"]}}')).mark,'F');
    assert.equal((await run('{"fields":{}}')).mark,'I');
  }
} finally {
  rmSync(join(dir,'package.json'),{force:true});
  rmdirSync(dir);
}
