import assert from 'node:assert/strict';
import { tasks,prompt,history } from '../manifest-actions/manifest.mjs';
import { context,select } from './sections.mjs';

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
