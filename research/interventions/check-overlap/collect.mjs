import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { panel } from './fixture.mjs';
import { replay } from './pi.mjs';
import plan from './trials/mixed/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '6031bb051a07c45ddda719719e0b692974d5c741cfac6f564180227511b97552');
assert.deepEqual(plan.tasks, Object.keys(panel));
const scratch = mkdtempSync(join(tmpdir(), 'batch-log-'));
console.log(scratch);
const date = new Date().toISOString().slice(0, 10);
const rows = [];
for (const { task, repeat } of jobs) {
  if (rows.some(row => row.task === task && row.repeat === repeat)) continue;
  const start = performance.now();
  const result = await replay(task, repeat === 2);
  const row = { task, repeat, ...result, elapsedMs: Math.round(performance.now() - start) };
  rows.push(row);
  appendFileSync(join(scratch, 'rows.jsonl'), JSON.stringify({ planHash, date, row }) + '\n');
  console.log(task, repeat);
}
const content = '{"planHash":"' + planHash + '","date":"' + date + '","rows":[\n' +
  rows.map(row => JSON.stringify(row)).join(',\n') + '\n]}\n';
writeFileSync(join(scratch, 'observations.json'), content);
