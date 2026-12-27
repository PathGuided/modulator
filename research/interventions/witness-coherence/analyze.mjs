import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { flags } from './observe.mjs';
import plan from './trials/replay/plan.json' with { type: 'json' };

const read = file => JSON.parse(readFileSync(new URL('./trials/replay/' + file, import.meta.url)));
const { jobs, planHash } = assignments(plan);
const { date, rows, planHash: observed } = read('observations.json');
assert.equal(observed, planHash);
assert.deepEqual(rows.map(row => row.task), [...new Set(jobs.map(job => job.task))]);
const counts = {};
const outcomes = jobs.map(job => {
  const row = rows.find(r => r.task === job.task);
  for (const [key, size] of [['git', 5], ['tree', 4]]) {
    const values = row[key];
    assert.equal(values.length, size);
    values.forEach(v => assert.ok(v === null || Number.isInteger(v) && v === values.indexOf(v)));
  }
  assert.equal(row.correct.length, 3);
  assert.ok(row.correct.every(v => typeof v === 'boolean'));
  const broken = row.correct.includes(false);
  const qualify = flags(row)[job.arm];
  const tally = counts[job.arm] ??= { missed: [], unnecessary: [] };
  if (!qualify && broken) tally.missed.push(job.task);
  if (qualify && !broken) tally.unnecessary.push(job.task);
  return { ...job, mark: qualify === broken ? 'P' : 'F', usd: 0 };
});
const scored = score(plan, { date, planHash, outcomes });
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...scored, counts }, null, 2));
else {
  const result = read('result.json');
  for (const [key, value] of Object.entries({ ...scored, counts })) assert.deepEqual(result[key], value);
  console.table(scored.scores);
  console.log(counts);
}
