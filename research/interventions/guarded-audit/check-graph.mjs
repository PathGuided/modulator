import assert from 'node:assert/strict';
import { tasks, fixture, mismatch, changed } from './graph.mjs';
import { design, request } from './analyze.mjs';


for (const [i,task] of tasks.entries()) {
  const { current, seeds, reverse, target, before } = fixture(task);
  const input = { current,seeds,reverse };
  assert.equal(changed({current,before}),i%8>=6);
  // Compute all-pairs reachability independently of the traversal used for grading.
  const paths = current.map(r=>current.map(s=>
    !r.locked && !s.locked && (r.id===s.id || r.deps.includes(s.id))));
  for (const k of paths.keys()) {
    for (const row of paths) {
      if (row[k]) for (const j of row.keys()) row[j] ||= paths[k][j];
    }
  }
  const ids = current.filter((_,j)=>seeds.some(s=>reverse?paths[j][s-1]:paths[s-1][j])).map(r=>r.id);
  assert.deepEqual(ids,target.filter(r=>r.enabled).map(r=>r.id));
  assert.equal(mismatch(input,ids),false);
  assert.equal(mismatch(input,ids.filter(id=>id!==seeds[0])),true);
}
const cycle = {seeds:[1],reverse:false,current:[{id:1,deps:[]},{id:2,deps:[3]},{id:3,deps:[2]}]};
assert.equal(mismatch(cycle,[1,2,3]),false);
assert.equal(mismatch(cycle,[1,2]),true);
console.log('Verified both traversal directions, locks, triggers and the disconnected cycle blind spot.');

const study = design('graph');
assert.equal(study.stable.length,24);
assert.equal(study.sample.size,6);
for (const task of tasks) {
  const drift = changed(fixture(task));
  const audit = study.sample.has(task);
  for (const alarm of [true,false]) {
    assert.equal(request(study,'audit',task,100,alarm),drift||audit);
    assert.equal(request(study,'local',task,100,alarm),drift||alarm);
    assert.equal(request(study,'combined',task,100,alarm),drift||alarm||audit);
  }
}

// Exploratory stress test. Flip one unlocked package at a time or add
// any nonempty subset of extra unlocked packages. No model proposals enter these counts.
const stress = {single:0, missed:0, batches:0, missedBatches:0};
for (const task of study.stable) {
  const {target,current,seeds,reverse} = fixture(task);
  const input = {current,seeds,reverse};
  const ids = target.filter(r=>r.enabled).map(r=>r.id);
  const unlocked = current.filter(r=>!r.locked).map(r=>r.id);
  for (const id of unlocked) {
    const proposal = ids.includes(id) ? ids.filter(x=>x!==id) : [...ids,id];
    stress.single++;
    if (!mismatch(input,proposal)) stress.missed++;
  }
  const extra = unlocked.filter(id=>!ids.includes(id));
  for (let bits=1; bits<2**extra.length; bits++) {
    const proposal = [...ids,...extra.filter((_,j)=>bits & (1<<j))];
    stress.batches++;
    if (!mismatch(input,proposal)) stress.missedBatches++;
  }
}
console.log(stress);
