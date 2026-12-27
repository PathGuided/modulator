import assert from 'node:assert/strict';
import { analyze, encode, read, tasks } from './analyze.mjs';
import { calibrate } from './calibration.mjs';
import { replay } from './replay.mjs';

calibrate();
const excerpts = {};
for (const task of tasks) {
  excerpts[task] = Object.fromEntries(Object.entries(replay(task)).map(([arm, entries]) => [arm, encode(entries)]));
}
const result = analyze(excerpts);
if (process.argv.includes('--print')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, ...saved } = read('result.json');
  assert.deepEqual(result, saved);
  console.log('Verified the reference, three faulty policies, two calibrations and twelve paired traces.');
}
