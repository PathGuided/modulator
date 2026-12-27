import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { panel, replay } from './fixture.mjs';
import plan from './trials/replay/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'cf2d82537cb282039d3b6b1d12a42b2c91fb0c15a7d3d37cfccef5d420b67bc6');
assert.deepEqual(plan.tasks, Object.keys(panel));
const date = new Date().toISOString().slice(0, 10);
const scratch = mkdtempSync(join(tmpdir(), 'coherence-output-'));
console.log(scratch);
const rows = [];
for (const { task } of jobs) {
  if (rows.some(row => row.task === task)) continue;
  const row = { task, ...await replay(panel[task]) };
  rows.push(row);
  appendFileSync(join(scratch, 'rows.jsonl'), JSON.stringify({ date, planHash, row }) + '\n');
  console.log(task);
}
const content = '{"planHash":"' + planHash + '","date":"' + date + '","rows":[\n' +
  rows.map(row => JSON.stringify(row)).join(',\n') + '\n]}\n';
writeFileSync(join(scratch, 'observations.json'), content);
