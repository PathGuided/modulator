import assert from 'node:assert/strict';
import { pair } from './probe.mjs';
import { grade } from './policy.mjs';

const controls = await pair('csv-layout', ({ write, project }) => write('src/api.ts', project.files['src/api.ts']));
const sibling = await pair('event-offset', ({ write }) => write('src/metrics.ts', 'export const count = 0;\n'));
assert.deepEqual(controls.map(r => [r.refused, r.broken]), [[false, false], [true, true]]);
assert.deepEqual(sibling.map(r => [r.refused, r.broken]), [[false, false], [true, false]]);
const rows = [...controls, ...sibling];
const marks = policy => rows.map(row => grade(policy(row), row)).join('');
assert.equal(marks(row => Boolean(row.cues.stock)), 'PFPF');
assert.equal(marks(row => Boolean(row.cues.stack)), 'PPPP');
for (const mutant of [() => false, () => true, row => row.broken, row => !row.refused]) {
  assert(marks(mutant).includes('F'));
}
assert.equal(grade(false, { refused: false, broken: true }), 'F');
console.log('Calibration passed. Stock 2/4, input comparison 4/4, four mutants rejected.');
