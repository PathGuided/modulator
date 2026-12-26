import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tasks,fixture,target,prompt,collect } from './exemplars.mjs';

const dir=mkdtempSync(join(tmpdir(),'exemplars-'));
try {
  for (const task of tasks) {
    const {manifest,section,anchor,other}=fixture(task);
    const pair=['matched','unrelated'].map(arm=>prompt(task,arm));
    assert.equal(pair[0].length,pair[1].length,task);
    for (const [i,key] of [anchor,other].entries()) {
      const view=JSON.parse(pair[i].split('\n')[2]);
      assert.deepEqual(view,{[section]:{[key]:manifest[section][key]}});
    }
    assert.deepEqual(JSON.parse(prompt(task,'full').split('\n')[2]),manifest);
    const ticket=pair[0].split('\n')[1];
    const [,from,to]=ticket.match(/Replace (\w+) with (\w+)/);
    const key=anchor.replace(from,to);
    let value=JSON.parse(JSON.stringify(manifest[section][anchor]).replaceAll(from,to));
    const flag=ticket.match(/flag with (--\w+)/);
    if (flag) value=value.replace(/--\w+$/,flag[1]);
    assert.ok(!Object.hasOwn(manifest[section],key));
    manifest[section][key]=value;
    assert.deepEqual(target(task),manifest);
    const run=async (action,arm)=>collect({task,arm},dir,async()=>({
      text:JSON.stringify(action),cutoff:false,call:{usd:0},
    }));
    for (const arm of ['full','matched','unrelated']) {
      const patch={[section]:{[key]:value}};
      assert.equal((await run({merge:patch},arm)).mark,'P');
      assert.equal((await run({merge:{...patch,name:'changed'}},arm)).mark,'F');
      assert.equal((await run({merge:[]},arm)).mark,'I');
    }
  }
} finally {
  rmSync(join(dir,'package.json'),{force:true});
  rmdirSync(dir);
}
console.log('Checked excerpt matching, hand-written targets and whole-file grading.');
