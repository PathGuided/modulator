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
