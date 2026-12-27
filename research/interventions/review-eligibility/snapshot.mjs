import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import plan from './trials/finish/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
assert.equal(rows.length, jobs.length);
for (const [i, row] of rows.entries()) {
  assert.equal(row.planHash, planHash);
  assert.equal(row.arm, jobs[i].arm);
  assert.equal(row.task, jobs[i].task);
}
const data = rows.map(({ task, arm, result }) => JSON.stringify({ task, arm, result }));
console.log('{"planHash":"' + planHash + '","date":"' + rows[0].date + '","rows":[\n' + data.join(',\n') + '\n]}');
