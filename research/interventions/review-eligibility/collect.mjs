import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { run } from './replay.mjs';
import { panel } from './cases.mjs';
import plan from './trials/finish/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '3d41cef0db76c01abc3b364a2e307da1c1cac13cd105b5a9193119f97d9ec3c4');
assert.deepEqual(panel.map(p => p.id), plan.tasks);
const file = join(mkdtempSync(join(tmpdir(), 'finish-')), 'rows.jsonl');
console.log(file);
const date = new Date().toISOString().slice(0, 10);
for (const { task, arm } of jobs) {
  const result = await run(arm, panel.find(p => p.id === task));
  const row = { planHash, date, task, arm, result };
  appendFileSync(file, JSON.stringify(row) + '\n');
  console.log(task, arm, result.stops.map(([stop]) => stop).join(' '));
}
