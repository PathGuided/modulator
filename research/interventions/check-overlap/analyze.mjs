import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { panel } from './fixture.mjs';
import { flags } from './policy.mjs';
import plan from './trials/mixed/plan.json' with { type: 'json' };

const read = file => JSON.parse(readFileSync(new URL('./trials/mixed/' + file, import.meta.url)));
const { jobs, planHash } = assignments(plan);
const { planHash: saved, date, rows } = read('observations.json');
assert.equal(planHash, saved);
assert.deepEqual(plan.tasks, Object.keys(panel));
assert.equal(rows.length, plan.tasks.length * plan.repeats);
const at = (task, repeat) => rows.find(r => r.task === task && r.repeat === repeat);
const counts = {}, free = {};
const outcomes = jobs.map(job => {
  const { arm, task, repeat } = job;
  const row = at(task, repeat);
  for (const key of ['stock', 'overlap', 'partial', 'pass', 'stale', 'broken']) assert.equal(typeof row[key], 'boolean');
  const flag = flags(row)[arm];
  const tally = counts[arm] ??= { missedStale: 0, missedBroken: 0, freshFlags: 0, orderChanges: 0 };
  if (!flag && row.stale) tally.missedStale++;
  if (!flag && row.broken) tally.missedBroken++;
  if (flag && !row.stale) tally.freshFlags++;
  if (repeat === 2 && flag !== flags(at(task, 1))[arm]) tally.orderChanges++;
  if (panel[task] === 'free') {
    const f = free[arm] ??= { stale: 0, flagged: 0, total: 0 };
    f.stale += row.stale;
    f.flagged += flag;
    f.total++;
  }
  return { ...job, mark: flag === row.stale ? 'P' : 'F', usd: 0, elapsedMs: row.elapsedMs };
});
const result = score(plan, { date, planHash, outcomes });
console.table(result.scores);
console.table(counts);
console.table(free);
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...result, counts, free }));
else {
  const expected = read('result.json');
  assert.equal(expected.planHash, planHash);
  assert.equal(expected.date, date);
  assert.deepEqual(expected.scores, result.scores);
  assert.deepEqual(expected.counts, counts);
  assert.deepEqual(expected.free, free);
}
