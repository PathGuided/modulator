import assert from 'node:assert/strict';
import { allowed, execute, changed, fixture, tasks, parse } from './config.mjs';
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inclusion, request, design } from './analyze.mjs';
import { enumerate } from './sampling.mjs';

const rules = [
  (a,b,c,d,e) => a+b+c===2 || d*e,
  (a,b,c,d,e) => (a||b) && (!c||d||e),
  (a,b,c,d,e) => e ? a!==b : c===d && (a||b),
  (a,b,c,d,e) => e ? a+b+c+d===2 : a+b+c+d>=3,
];
for (const [i,task] of tasks.entries()) {
  const example=fixture(task);
  const {before,current,target}=example;
  assert.equal(changed(example),i%12>=8);
  for (const r of target) {
    const bits=[16,8,4,2,1].map(v=>Number(!!(r.mask&v)));
    assert.equal(r.enabled,!r.locked && Boolean(rules[Math.floor(i/12)](...bits)));
    assert.equal(allowed(before,current,[r.id]), !r.locked && r.generation===1);
  }
  const ids=target.filter(r=>r.enabled).map(r=>r.id);
  assert.ok(allowed(current,current,ids));
  assert.ok(allowed(current,current,ids.slice(1)));
  assert.equal(allowed(current,current,[0]),false);
}
assert.equal(parse({text:'{"ids":[2,2],"confidence":90}'}).mark,'I');
assert.equal(parse({text:'{"ids":[2],"confidence":90}'}).confidence,90);
assert.equal(parse({text:'{}',cutoff:true}).mark,'C');
console.log('Checked target truth tables, change triggers, permission decisions and parsing.');

// Rehearse writes on disposable files and check final state independently.
const study = design('config');
const {sample,stable} = study;

assert.equal(stable.length,32);
assert.equal(sample.size,8);
assert.equal(inclusion(32,8,0),1);
assert.equal(inclusion(32,8,1),0.25);
assert.equal(inclusion(32,8,2),7/124);
assert.equal(inclusion(32,8,9),0);
assert.equal(inclusion(32,32,12),1);
const dir = mkdtempSync(join(tmpdir(),'packages-'));
try {
  for (const task of tasks) {
    const e = fixture(task);
    const ids = e.target.filter(r=>r.enabled).map(r=>r.id);
    const read = () => JSON.parse(readFileSync(join(dir,'packages.json')));
    assert.equal(execute(dir,e,e.current,ids).mark,'P');
    assert.deepEqual(read(),e.target);
    assert.deepEqual(execute(dir,e,e.current,ids.slice(1)),{mark:'F',blocked:false});
    assert.equal(read().find(r=>r.id===ids[0]).enabled,false);
    const stale = e.current.find(r=>r.locked || r.generation!==1);
    if (stale) {
      const batch = [ids.find(id=>id!==stale.id),stale.id];
      assert.deepEqual(execute(dir,e,e.before,batch),{mark:'F',blocked:true});
      assert.deepEqual(read(),e.current);
    }
    for (const confidence of [0,89,90,100]) {
      assert.equal(request(study,'audit',task,confidence),changed(e)||sample.has(task));
      assert.equal(request(study,'confidence',task,confidence),changed(e)||sample.has(task)||confidence<90);
      assert.equal(request(study,'gate',task,confidence),changed(e));
    }
    assert.equal(request(study,'full',task,undefined),false);
  }
} finally {
  unlinkSync(join(dir,'packages.json'));
  rmdirSync(dir);
}
console.log('Checked guarded writes, permitted omissions, sampling and policy boundaries.');

// Of three possible single audits, only the first restores a missed pass.
// The second spoils a correct result, and the third cannot review a cutoff.
const miniature = [
  {initial:{mark:'F'},review:{mark:'P'},calls:[{}, {usd:1}]},
  {initial:{mark:'P'},review:{mark:'F'},calls:[{}, {usd:1}]},
  {initial:{mark:'C'},calls:[{}]},
];
assert.deepEqual(enumerate(miniature,1,{passes:1,losses:1,wrong:1,usd:1},{perPass:3,wrong:1}),
  {draws:3,noLostPass:1,meetsCost:2,meetsCostAndReliability:1});
