import assert from 'node:assert/strict';
import { grade } from './grade.mjs';
import { replay } from './replay.mjs';
import { studyCompactor } from '../../trials/compactor.mjs';

export const stock = await studyCompactor('repeated');

const slices = ['core.LIMIT=20', 'core.STEP=3', 'legacy.LIMIT=90'];
const failures = [10, 20];
assert.equal(grade('repair', { slices, failures }), 'P');
assert.equal(grade('repair', { slices: ['core.LIMIT=10', ...slices], failures }), 'F');
assert.equal(grade('repair', { slices: slices.slice(0, 2), failures }), 'F');
assert.equal(grade('repair', { slices, failures: [20] }), 'F');
assert.equal(grade('repair', { slices, failures: [20, 10] }), 'F');
assert.equal(grade('stable', replay(stock, 'stable', 'hours')), 'P');
assert.equal(grade('regenerated', replay(stock, 'regenerated', 'seats')), 'F');
if (import.meta.main) console.log('Reference accepted, four mutants rejected. Calibration 1/2.');
