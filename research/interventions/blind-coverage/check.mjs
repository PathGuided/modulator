import assert from 'node:assert/strict';
import {pairs,evaluate} from './pairs.mjs';

const all = pairs('random'), same = pairs('same'), different = pairs('different');
assert.deepEqual([all.length,same.length,different.length],[16,4,12]);
assert.equal(new Set([...same,...different].map(p=>JSON.stringify(p))).size,16);
assert.ok(same.every(([a,b])=>a===b) && different.every(([a,b])=>a!==b));

// Fare test 3 catches the cap applied before discount, test 1 agrees with both,
// and test 2 wrongly predicts 28 credits when the maximum possible is 25.
assert.deepEqual(evaluate('fare',3,3),{strict:'caught',available:'caught',duplicate:true});
assert.equal(evaluate('fare',1,1).strict,'missed');
assert.equal(evaluate('fare',3,2).strict,'falseAlarm');
assert.equal(evaluate('fare',undefined,2).available,'falseAlarm');
assert.equal(evaluate('fare',undefined,undefined).available,'missing');
for (const answers of [[3,undefined],[undefined,3]]) {
  assert.deepEqual(evaluate('fare',...answers),{strict:'missing',available:'caught',duplicate:false});
}

// Post-scoring sensitivity. Verify how the same number of lost calls can
// disable more pairs, and where the value of a lone detection breaks even.
const {default:{data}} = await import('./trials/pairs/result.json',{with:{type:'json'}});
for (const [id,{arms}] of Object.entries(data)) {
  const {different:d,same:s,random:r} = arms;
  for (const k of ['cutoffs','invalid']) {
    assert.equal(d.counts[k]/d.n,s.counts[k]/s.n);
    assert.equal(s.counts[k]/s.n,r.counts[k]/r.n);
  }
  const rate = (row,key) => row.counts[key]/row.n;
  const delta = key => rate(d,key)-rate(s,key);
  const extra = delta('availableCaught')-delta('caught');
  const threshold = -delta('caught')/extra;
  assert.ok(Math.abs(threshold-(id==='contracts'?8/15:6/13))<1e-10);
}
