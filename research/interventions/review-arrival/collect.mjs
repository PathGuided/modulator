import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { panel } from './cases.mjs';
import { replay } from './replay.mjs';
import plan from './trials/settle/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'b442175fc3020da583d731e89f840256d1e3c81c916064d1c7fdb98a03c70605');
assert.deepEqual(plan.tasks, Object.keys(panel));
const scratch = mkdtempSync(join(tmpdir(), 'arrival-log-'));
console.log(scratch);
const date = new Date().toISOString().slice(0, 10);
const rows = [];
for (const { task, arm } of jobs) {
  const start = performance.now();
  const observation = await replay(arm, task, panel[task]);
  const row = { task, arm, ...observation, elapsedMs: Math.round(performance.now() - start) };
  const prior = rows.find(r => r.task === task);
  if (prior) assert.equal(row.correct, prior.correct);
  rows.push(row);
  appendFileSync(join(scratch, 'rows.jsonl'), JSON.stringify({ planHash, date, row }) + '\n');
  console.log(rows.length, task, arm);
}
const content = '{"planHash":"' + planHash + '","date":"' + date + '","rows":[\n' +
  rows.map(row => JSON.stringify(row)).join(',\n') + '\n]}\n';
writeFileSync(join(scratch, 'observations.json'), content);
