import assert from 'node:assert/strict';
import { tasks,slots,prompt,examples,expected,runs,grade } from './schedule.mjs';

function minutes(clock) {
  const [h,m]=clock.split(':').map(Number);
  return 60*h+m;
}
function interval(line) {
  const [,a,left,b,right]=line.match(/from (\d\d:\d\d) (inclusive|exclusive) to (\d\d:\d\d) (inclusive|exclusive)/);
  return x=>(left==='inclusive'?x>=minutes(a):x>minutes(a)) &&
            (right==='inclusive'?x<=minutes(b):x<minutes(b));
}

for (const [i,task] of tasks.entries()) {
  const lines=prompt(task,'boundary').split('\n');
  const shift=Number(lines[1].match(/\((-?\d+)\)/)[1]);
  const open=interval(lines[2]), paused=interval(lines[3]);
  const target=expected[i];
  for (const s of slots) {
    const local=(s*5+1440+shift)%1440;
    assert.equal(runs(target,s),open(local)&&!paused(local),task+' '+s);
  }
  for (const arm of ['boundary','interior']) {
    for (const {slot,run} of examples(task,arm)) {
      assert.equal(runs(target,slot),run);
      assert.equal([1,287].some(d=>runs(target,(slot+d)%288)!==run),arm==='boundary');
    }
  }
  assert.equal(prompt(task,'boundary').length,prompt(task,'interior').length);
  assert.deepEqual(grade(task,expected[i^1]),{mark:'F',errors:4,extra:2,edgeOnly:true});
  assert.equal(grade(task,[...target].reverse()).mark,'P');
  assert.equal(grade(task,[]).edgeOnly,false);
}
console.log('All 3,456 ticks match the text. Probe labels, positions and reversed endpoints checked.');
