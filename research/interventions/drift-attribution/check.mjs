import assert from 'node:assert/strict';
import { mutationAudit, episode } from './fixture.mjs';
import { policies } from './policies.mjs';

mutationAudit();
const calibration = [
  episode({}, 'shipment', 8),
  episode({ initial: { 'input.json': 15.1 }, drift: { 'input.json': 14.2 } }, 'inventory', 15),
];
assert.deepEqual(calibration.map(c => c.rescues), [true, false]);
assert.equal(calibration.filter(c => policies.perSuite(c.observed) === c.rescues).length, 1);
console.log('Reference passed. Rejected 3/3 mutants. Baseline matched 1/2 calibration judgments.');
