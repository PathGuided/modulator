import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { panel } from './projects.mjs';
import { replay } from './replay.mjs';
import plan from './trials/settlement/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '3365288ec6654bdf61caaf6c74d49dcb46886e4ea0b41042d26640ce0e46cb1a');
assert.deepEqual(plan.tasks, panel);
const scratch = mkdtempSync(join(tmpdir(), 'settlement-'));
console.log(scratch);
const date = new Date().toISOString().slice(0, 10);
const results = [];
for (const task of new Set(jobs.map(j => j.task))) {
  const row = await replay(task);
  results.push(JSON.stringify(row));
  appendFileSync(join(scratch, 'rows.jsonl'), JSON.stringify({ task, planHash, date, row }) + '\n');
  console.log(task, row.turns);
}
const content = '{"planHash":"' + planHash + '","date":"' + date + '","rows":[\n' + results.join(',\n') + '\n]}\n';
writeFileSync(join(scratch, 'observations.json'), content);
