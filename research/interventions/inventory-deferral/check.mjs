import assert from 'node:assert/strict';
import { accepts, allows, tickets } from './scope.mjs';

const masks = Array.from({length:128}, (_,i) => i);
const subsets = catalog => masks.map(m => catalog.filter((_,i) => m & (1 << i)));
const sample = ['one','two','three','four','five','six','seven'];
const inputs = subsets(sample);
const keys = new Map();

// Build the grammar independently, tracking item sets as bit masks.
function enumerate(key = '', required = 0, forbidden = 0, a = 0, b = 0) {
  if (key.length < 7) {
    const bit = 1 << key.length;
    enumerate(key+'O',required,forbidden,a,b);
    enumerate(key+'R',required|bit,forbidden,a,b);
    enumerate(key+'F',required,forbidden|bit,a,b);
    if (!a) enumerate(key+'A',required,forbidden,bit,b);
    if (!b) enumerate(key+'B',required,forbidden,a,bit);
    return;
  }
  if (Boolean(a) !== Boolean(b)) return;
  let signature = '';
  for (const mask of masks) {
    const valid = (mask & required) === required && !(mask & forbidden) &&
      (!(mask & a) || Boolean(mask & b));
    assert.equal(allows(key,inputs[mask],sample),valid,key+' subset '+mask);
    signature += valid ? '1' : '0';
  }
  assert.ok(!keys.has(signature),'Equivalent keys '+keys.get(signature)+' and '+key);
  keys.set(signature,key);
}
enumerate();
assert.equal(keys.size,3**7 + 7*6*3**5);

assert.equal(new Set(tickets.map(t => t.id)).size,tickets.length);
for (const {id,catalog,key} of tickets) {
  assert.equal(catalog.length,7,id);
  assert.equal(new Set(catalog).size,7,id);
  const signature = subsets(catalog).map(items => {
    const expected = accepts(id,items);
    assert.equal(typeof expected,'boolean',id);
    if (key !== null) assert.equal(allows(key,items,catalog),expected,id+' '+items);
    return Number(expected);
  }).join('');
  assert.equal(keys.get(signature) ?? null,key,id);
}
console.log('Checked',keys.size,'unique keys and',tickets.length,'tickets on all 128 subsets.');

import {grade,selections} from './scope.mjs';
import {compare} from './analyze.mjs';

const rows=[];
for (const {id,catalog,key} of tickets) {
  const batch=selections(id);
  assert.equal(new Set(batch.map(s=>s.join(' '))).size,7);
  for(const s of batch) {
    assert.equal(s.length,new Set(s).size);
    assert.ok(s.every(item=>catalog.includes(item)));
  }
  const answers=batch.map(s=>accepts(id,s)?'Y':'N');
  for (const arm of ['direct','inventory']) {
    const answer=arm==='direct'?answers:key?[...key]:'DEFER';
    const result=grade(id,arm,JSON.stringify(answer),false);
    assert.equal(result.mark,arm==='inventory' && !key?'F':'P');
    rows.push({arm,task:id,usd:arm==='direct'?10:2,...result});
  }
  for(const invalid of ['AOOOOOO','AABBOOO','ROO','BROOOOF']) {
    assert.equal(grade(id,'inventory',JSON.stringify([...invalid]),false).mark,'I');
  }
  assert.equal(grade(id,'direct','"DEFER"',false).mark,'I');
}
const replay=compare(rows);
assert.equal(replay.decision,'advance');
assert.equal(replay.policy.usd,12*2+6*10);
assert.equal(replay.policy.passes,12);
const failed=rows.map(r=>r.task!=='docs'?r:
  r.arm==='direct'?{...r,mark:'C'}:{arm:r.arm,task:r.task,usd:r.usd,mark:'I'});
const loss=compare(failed);
assert.equal(loss.decision,'hold');
assert.equal(loss.policy.cutoffs,1);
assert.equal(loss.policy.usd,replay.policy.usd);
assert.equal(loss.policy.passes,11);
