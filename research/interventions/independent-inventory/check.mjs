import assert from 'node:assert/strict';
import * as manifest from './screen.mjs';
import * as choices from './choices.mjs';
import * as prerequisites from './prerequisites.mjs';

// Expected decisions derived separately from the natural-language release requests.
const releaseAnswers=['100010','111010','100100','010010','101000','101011','000101','010010'];
for(const study of [manifest,choices,prerequisites]) {
  const {tickets,candidates,applyInventory,grade,truth,requiredKey}=study;
  const width=tickets[0].catalog.length;
  for (const [i,{id,catalog}] of tickets.entries()) {
    const proposals=candidates(id);
    for(const p of proposals) {
      assert.equal(p.length,new Set(p).size);
      assert.ok(p.every(item=>catalog.includes(item)));
    }
    const target=truth(id);
    if(study===manifest) assert.equal(target.map(Number).join(''),releaseAnswers[i]);
    const gold=requiredKey(id);
    assert.deepEqual(applyInventory(id,gold),target);
    const roles=JSON.stringify(gold);
    if(study===prerequisites) {
      for(const [from,to] of [['A','B'],['B','A'],['A','O'],['B','O']]) {
        const invalid=gold.map(x=>x===from?to:x);
        assert.equal(grade(id,'blind',JSON.stringify(invalid),false).mark,'I');
      }
      const reversed=gold.map(x=>x==='A'?'B':x==='B'?'A':x);
      assert.ok(grade(id,'blind',JSON.stringify(reversed),false).errors.includes('A'));
    }
    for (const arm of ['blind','visible']) {
      const correct=grade(id,arm,roles,false);
      assert.equal(correct.mark,'P');
      assert.equal(correct.classificationErrors,0);
      assert.equal(grade(id,arm,roles,true).mark,'C');
      assert.equal(grade(id,arm,'[]',false).mark,'I');
    }
    for(let mask=0;mask<2**width;mask++) {
      const verdicts=target.map((_,j)=>Boolean(mask & 2**j));
      const answer=study===manifest?verdicts:verdicts.map(x=>x?'Y':'N');
      const row=grade(id,'direct',JSON.stringify(answer),false);
      const errors=target.map((v,j)=>v===verdicts[j]?'.':v?'R':'A').join('');
      assert.equal(row.errors,errors);
      assert.equal(row.mark,errors==='.'.repeat(width)?'P':'F');
    }
    if(study===manifest) {
      let equivalent=0;
      for(let mask=0;mask<3**width;mask++) {
        const labels=[...mask.toString(3).padStart(width,'0')].map(n=>'ROF'[n]);
        if(grade(id,'blind',JSON.stringify(labels),false).mark==='P') equivalent++;
      }
      console.log(id,equivalent,'inventories give the target decisions');
    }
  }
}
