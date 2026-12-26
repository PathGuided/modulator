import assert from 'node:assert/strict';
import { applyMoves } from './moves.mjs';
import { tasks,fixture,expected } from './operations.mjs';

const programs = [
  [['hot','AC'],['hot','BD'],['!hot','CD']],
  [['slow','BC'],['!slow','AB'],['!slow','CD']],
  [['hot','AD'],['!hot','BC']],
  [['slow','AB'],['slow','CD'],['hot','BD']],
  [['hot','BD'],['slow','AB']],
  [['slow','BC'],['hot','L']],
  [['slow','R'],['hot','AC']],
  [['hot','L'],['!hot','R'],['slow','AB']],
];
for (const task of tasks) {
  const example=fixture(task);
  const {rows,rule}=example;
  const before=structuredClone(rows);
  const actual=applyMoves(rows,programs[rule]).map(xs=>xs.sort((a,b)=>a-b));
  assert.deepEqual(actual,expected(example),task);
  assert.deepEqual(rows,before);
  for (const moves of [[['hot','AA']],[['all','AZ']],[['cold','AB']],Array(9).fill(['all','L'])]) {
    assert.equal(applyMoves(rows,moves),null);
  }
}
console.log('All eight programs agree with independent slot tables on both inventories.');
