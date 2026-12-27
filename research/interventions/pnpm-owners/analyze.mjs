import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { calibration, expected, workspace } from './fixtures.mjs';
import { execute } from './host.mjs';
import { arms, candidates } from './owners.mjs';
import { grade } from './grade.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/workspaces/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'b190e598ff0189a0baba71c2d142fa280e1a77d8eb55a316b002d27c59e6f130');
assert.deepEqual(Object.keys(plan.arms), arms);
assert.equal(new Set([...plan.cases, ...calibration].map(c => c[0])).size, plan.tasks.length + calibration.length);
const rows = [];
for (const spec of plan.cases) {
  const { reminder, observation } = await execute(workspace(spec));
  const labels = expected(spec[4]);
  const outcomes = Object.fromEntries(arms.map(arm => [arm, grade(labels, candidates(observation, arm))]));
  rows.push({ reminder, eligible: Boolean(observation), outcomes });
}
const outcomes = jobs.map(job => ({
  ...job, usd: 0, mark: rows[plan.tasks.indexOf(job.task)].outcomes[job.arm].mark,
}));
const results = score(plan, { planHash, date: '2026-12-27', outcomes });
results.reminders = rows.map(row => Number(row.reminder)).join('');
results.eligible = rows.map(row => Number(row.eligible)).join('');
const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const passes = row => [...row.marks].filter(s => s === 'P').length;
for (const result of results.scores) {
  for (const key of ['missed', 'extra']) result[key] = rows.map(row => row.outcomes[result.arm][key]);
  console.error(result.arm, result.marks, passes(result), 'missed', sum(result.missed), 'extra', sum(result.extra));
}
const [stock, declarations, imports, quoted, joined, production] = results.scores;
const gains = passes(joined) - passes(stock);
const better = [declarations, imports, quoted].every(row => passes(joined) > passes(row));
const advance = gains >= 4 && better && passes(joined) >= passes(production) && sum(joined.extra) <= 1;
const decision = gains <= 0 || sum(joined.extra) > 3 ? 'retire' : advance ? 'advance' : 'hold';
console.error(decision);
if (process.argv.includes('--report')) console.log(JSON.stringify(results));
else {
  const saved = read('result');
  summarize(plan, saved);
  const { decision: stored, finding, next, ...evidence } = saved;
  assert.equal(decision, stored);
  assert.deepEqual(evidence, results);
}
