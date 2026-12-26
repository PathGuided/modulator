import assert from 'node:assert/strict';
import { tasks,fixture,expected,expand } from './priority.mjs';

const programs=[
  [['edge','AE'],['!edge','BC']],
  [['legacy','AE'],['legacy','BD'],['!legacy','CD']],
  [['edge','BE'],['legacy','AB']],
  [['legacy','R'],['edge','AC']],
  [['edge','L'],['!edge','R']],
  [['all','CE'],['legacy','L']],
  [['!edge','DE'],['!legacy','BD']],
  [['legacy','BE'],['!legacy','AD'],['!legacy','BC']],
  [['all','AD'],['edge','CD']],
  [['legacy','L'],['edge','R']],
  [['edge','AB'],['edge','DE'],['!edge','AC']],
  [['legacy','CD'],['!edge','AE'],['all','BD']],
];
for (const task of tasks) {
  const e=fixture(task);
  assert.deepEqual(expand(e.rows,programs[e.rule]),expected(e),task);
  assert.equal(expand(e.rows,[['edge','AF']]),null);
  assert.equal(expand(e.rows,[['hot','AB']]),null);
}
console.log('Verified all twelve priority transformations and vocabulary isolation.');
