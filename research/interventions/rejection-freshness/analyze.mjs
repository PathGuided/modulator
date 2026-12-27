import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { panel } from './projects.mjs';
import plan from './trials/settlement/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
const read = name => JSON.parse(readFileSync(new URL('./trials/settlement/' + name, import.meta.url)));
const saved = read('observations.json');
assert.equal(saved.planHash, planHash);
assert.deepEqual(saved.rows.map(row => row.id), [...new Set(jobs.map(job => job.task))]);
assert.deepEqual(panel, plan.tasks);
const counts = {};
const outcomes = jobs.map(job => {
  const { warnings, broken, turns } = saved.rows.find(row => row.id === job.task);
  assert.deepEqual(Object.keys(warnings), Object.keys(plan.arms));
  const warned = warnings[job.arm];
  assert.equal(typeof warned, 'boolean');
  assert.equal(typeof broken, 'boolean');
  assert.ok(Number.isSafeInteger(turns) && turns > 0);
  const total = counts[job.arm] ??= { alerts: 0, falseAlarms: 0, missed: 0, turns: 0 };
  total.turns += turns;
  total.alerts += warned;
  if (warned && !broken) total.falseAlarms++;
  if (!warned && broken) total.missed++;
  return { ...job, mark: warned === broken ? 'P' : 'F', usd: 0 };
});
const result = score(plan, { planHash, date: saved.date, outcomes });
console.table(result.scores);
console.table(counts);
if (!process.argv.includes('--report')) {
  const expected = read('result.json');
  assert.equal(expected.planHash, planHash);
  assert.equal(expected.date, saved.date);
  assert.deepEqual(expected.scores, result.scores);
  assert.deepEqual(expected.counts, counts);
}
