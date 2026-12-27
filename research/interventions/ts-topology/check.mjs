import assert from 'node:assert/strict';
import { bad, good, grade, probe } from './probe.mjs';

const flags = { 'src/output/flags.ts': good };
const changed = probe({ id: 'release-flags', before: flags, after: { 'src/output/flags.ts': bad } });
const snapshot = { 'src/storage/metadata.ts': good };
const stable = probe({ id: 'storage-schema', before: snapshot, after: snapshot, touch: true });
assert.equal(changed.broken, true);
assert.equal(changed.changed, true);
assert.equal(stable.broken, false);
assert.equal(stable.changed, false);
const results = arm => [changed, stable].map(r => grade(r.requests[arm], r)).join('');
assert.equal(results('stock'), 'FP');
assert.equal(results('text'), 'PP');
for (const mutant of ['always', 'present', 'count', 'paths', 'metadata']) assert(results(mutant).includes('F'));
console.log('Calibration passed. Stock 1/2, content 2/2. Five alternative signals failed at least one decision.');
