import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as merge from '../../../src/harness/compaction.mjs';
import { analyze, jobs, read } from './analyze.mjs';
import { stock } from './calibration.mjs';
import { replay } from './replay.mjs';

for (const file of ['replay.mjs', 'grade.mjs']) {
  const sha = createHash('sha256').update(readFileSync(new URL(file, import.meta.url))).digest('hex');
  assert.ok(read('plan.json').source.includes(sha), 'Unexpected change to ' + file);
}
const records = {};
for (const { arm, task } of jobs) {
  (records[task] ??= {})[arm] = replay({ stock, merge }[arm], task);
}
if (process.argv.includes('--print')) console.log(JSON.stringify({ ...analyze(records), records }, null, 2));
else {
  assert.deepEqual(records, read('result.json').records);
  console.log('Reproduced the calibration, mutation audit and all paired ledger records.');
}
