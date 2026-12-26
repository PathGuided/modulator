import assert from 'node:assert/strict';
import { allowed, changed, fixture, tasks, parse } from './config.mjs';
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
