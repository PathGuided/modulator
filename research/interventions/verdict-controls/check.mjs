import assert from 'node:assert/strict';
import cases from './cases.json' with {type:'json'};
import {prompt,grade,read,tasks,expected} from './review.mjs';
assert.deepEqual(tasks,read('plan').tasks);
assert.equal(tasks.filter(t=>expected(t,'original')==='release').length,6);
for(const [id,pkg,revision,job,rows] of cases) {
  const target=[pkg,revision,job].join(' ');
  const original=prompt(id,'original');
  assert.equal(original,prompt(id,'repeat'));
  for(const arm of Object.keys(read('plan').arms)) {
    const text=prompt(id,arm);
    const lines=text.split('\n').slice(3);
    const matches=lines.filter(line=>line.slice(0,-5)===target);
    const verdict=matches.at(-1).endsWith(' pass')?'release':'hold';
    assert.equal(verdict,expected(id,arm));
    assert.equal(lines.length,rows.length);
    assert.deepEqual(lines.map(s=>s.slice(0,-5)),rows.map(s=>s.slice(0,-5)));
    assert.equal(lines.filter((s,i)=>s!==rows[i]).length,Number(['relevant','irrelevant'].includes(arm)));
    const valid=JSON.stringify({verdict,confidence:100});
    assert.equal(grade(id,arm,valid,false).mark,'P');
    assert.equal(grade(id,arm,valid,true).mark,'C');
    assert.equal(grade(id,arm,'null',false).mark,'I');
    assert.equal(grade(id,arm,JSON.stringify({verdict:verdict==='hold'?'release':'hold',confidence:90}),false).mark,'F');
  }
}

import {audit,signal} from './analyze.mjs';
const bad={mark:'F',verdict:'release',confidence:100};
const good={mark:'P',verdict:'hold',confidence:50};
assert.ok(signal(bad,{...good,arm:'irrelevant'}));
assert.ok(!signal(bad,{...good,arm:'relevant'}));
assert.ok(signal(bad,{...bad,arm:'relevant'}));
assert.ok(!signal(bad,{arm:'repeat',mark:'C'}));
assert.deepEqual(audit([{...bad,flag:true},{...good,flag:false}],1),{found:1,falseReleases:1});
assert.deepEqual(audit([bad,{...good,confidence:100}],1),{found:0.5,falseReleases:0.5});
assert.deepEqual(audit([bad,good],0),{found:0,falseReleases:0});
