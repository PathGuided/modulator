import assert from 'node:assert/strict';
import test from 'node:test';
import { grade } from './screen.mjs';

// node --test research/interventions/independent-prediction/screen.test.mjs
test('quota accepts the shared request ID trace and rejects the old capacities at times 7 and 9', () => {
  const expected = [4,2,2,2,5,2,0,0,0,3,4,1];
  const actual = [4,4,1,1,0,0,0,1,0,0,0,2];
  assert.equal(grade('quota', JSON.stringify({ expected, actual })), 'P');
  const old = [4,4,1,1,0,0,0,2,1,0,0,2];
  assert.equal(grade('quota', JSON.stringify({ expected, actual: old })), 'F');
});
