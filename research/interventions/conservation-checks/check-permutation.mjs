import assert from 'node:assert/strict';
import { tasks,fixture,expand,expected } from './permutation.mjs';

// Separate hand calculation in destination order, independent of forward index arithmetic.
const table = [
  ['ADCB','BADC','ADCB','BADC'],
  ['CDAB','CDAB','DBCA','DBCA'],
  ['DABC','BCDA','DABC','BCDA'],
  ['DABC','DABC','BCDA','BCDA'],
  ['ABCD','CBAD','DABC','DCBA'],
  ['ABCD','BCDA','ABDC','BCAD'],
  ['BCDA','DABC','CBDA','DACB'],
  ['BCDA','ACDB','DABC','CABD'],
];
for (const t of tasks) {
  const example=fixture(t);
  const maps=table[example.rule];
  const {rows}=example;
  assert.deepEqual(expand(rows,maps).map(xs=>xs.sort((a,b)=>a-b)),expected(example),t);
  assert.equal(expand(rows,['AABC',...maps.slice(1)]),null);
  assert.notDeepEqual(expand(rows,maps.map(m=>m.slice(1)+m[0])).map(xs=>xs.sort((a,b)=>a-b)),expected(example));
}
console.log('All slot permutations agree with the independent forward grader.');
