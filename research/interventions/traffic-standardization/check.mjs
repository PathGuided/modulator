import assert from 'node:assert/strict';
import {tickets,prompt,expected,grade,read} from './canary.mjs';

assert.deepEqual(tickets.map(t=>t.id),read('plan').tasks);
for(const [index,{id,counts,mix}] of tickets.entries()) {
  assert.equal(mix.reduce((a,b)=>a+b),100);
  const target=expected(id);
  for(const arm of ['counts','rates','projected']) {
    const rows=prompt(id,arm).split('\n').slice(3,6).map(r=>r.split(' | '));
    for(const j of [0,1]) {
      let total=0;
      for(const [i,row] of rows.entries()) {
        const [n,d]=counts[i].slice(j*2,j*2+2);
        const shown=row[j+2];
        const size=parseInt(row[1],10)*100;
        assert.equal(size,mix[i]*100);
        assert.ok(d>0 && n>=0 && n<=d && size>0);
        assert.equal((n*size)%d,0);
        if(arm==='counts') assert.equal(shown,n+'/'+d);
        else assert.equal(Number(shown)*d,n*(arm==='rates'?10000:size));
        total+=n*size/d;
      }
      assert.equal(total,target[j]);
    }
  }
  const promote=target[1]<target[0];
  if(index%2) {
    const previous=expected(tickets[index-1].id);
    assert.notEqual(promote,previous[1]<previous[0]);
  }
  const answer=(a,b,y)=>JSON.stringify([a,b,y?'promote':'keep']);
  const correct=answer(...target,promote);
  assert.equal(grade(id,correct,false).mark,'P');
  assert.equal(grade(id,correct,true).mark,'C');
  assert.equal(grade(id,'[]',false).mark,'I');
  assert.equal(grade(id,answer(0,0,promote),false).mark,'F');
  assert.equal(grade(id,answer(...target,!promote),false).action,promote?'missed':'falsePromotion');
}
