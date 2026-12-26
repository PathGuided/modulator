import assert from 'node:assert/strict';
import { tasks, fixture, mismatch, changed } from './graph.mjs';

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
