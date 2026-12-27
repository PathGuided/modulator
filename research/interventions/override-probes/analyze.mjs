import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { candidates } from './cases.mjs';
import { measure, panels } from './probe.mjs';
import './check.mjs';

const load = name => JSON.parse(readFileSync(new URL('./trials/channel-pairs/' + name + '.json', import.meta.url)));
const plan = load('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '7df84a7d1251f9d261c99a6c6e6116e8201ab2c245c6a67ec1b9e5b84d04b9ce');
assert.deepEqual(plan.tasks, Object.keys(candidates));
assert.deepEqual(Object.keys(plan.arms), Object.keys(panels));
const changed = measure('study');
for (const task of plan.tasks) assert.ok(changed[task].length, 'Grid missed ' + task);
const outcomes = jobs.map(job => ({
  ...job, usd: 0,
  mark: panels[job.arm].some(test => changed[job.task].includes(test)) ? 'P' : 'F',
}));
const result = score(plan, { date: '2026-12-27', planHash, outcomes });
const wins = (one, other) => plan.tasks.filter((_, i) => one[i] === 'P' && other[i] === 'F');
const mixed = result.scores.find(row => row.arm === 'mixed').marks;
const against = {};
for (const { arm, marks } of result.scores) {
  console.log(arm, marks, panels[arm].length * plan.tasks.length, 'candidate calls');
  if (arm !== 'mixed') against[arm] = { gains: wins(mixed, marks), losses: wins(marks, mixed) };
}
const better = arm => against[arm].gains.length > against[arm].losses.length;
const { gains, losses } = against.singles;
const decision = !['singles', 'swap', 'fallback'].every(better) ? 'retire' :
  gains.length - losses.length >= 2 && losses.length <= 1 ? 'advance' : 'hold';
const actual = { ...result, changed, against, decision };
if (process.argv.includes('--show')) console.log(JSON.stringify(actual, null, 2));
else {
  const { finding, next, ...saved } = load('result');
  assert.deepEqual(actual, saved);
  console.log(decision, finding, next);
}

// Exploratory only. All subsets use the same observed comparisons.
for (const size of [1, 2, 3]) {
  const panelsOfSize = Array.from({ length: 2 ** panels.grid.length }, (_, mask) =>
    panels.grid.filter((_, i) => (mask & (1 << i)) !== 0)).filter(rows => rows.length === size);
  const counts = panelsOfSize.map(rows => plan.tasks.filter(task =>
    rows.some(key => changed[task].includes(key))).length);
  const best = Math.max(...counts);
  console.log('Post hoc', size, best, panelsOfSize.filter((_, i) => counts[i] === best));
}
