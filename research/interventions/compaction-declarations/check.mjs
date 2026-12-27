import assert from 'node:assert/strict';
import { analyze, read, tasks } from './analyze.mjs';
import { calibrate } from './calibration.mjs';
import { histories } from './histories.mjs';
import { replay } from './replay.mjs';

assert.deepEqual(histories.map(h => h.id), tasks);
await calibrate();
const receipts = {};
for (const task of histories) {
  const { expected, received } = await replay(task);
  receipts[task.id] = Object.fromEntries(Object.entries({ expected, ...received })
    .map(([key, ids]) => [key, ids.join(' ')]));
}
const result = analyze(receipts);
if (process.argv.includes('--print')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, ...saved } = read('result.json');
  assert.deepEqual(result, saved);
  console.log('Verified the reference, three mutants, two calibration modules and eighteen paired histories.');
}
