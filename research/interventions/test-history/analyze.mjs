import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { anchor } from './check.mjs';
import { fixes, labels, snapshot, rank, hits } from './rank.mjs';

const load = name => JSON.parse(readFileSync(new URL('./trials/first-check/' + name + '.json', import.meta.url)));
const plan = load('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'fee19318fba36316ed6bcc2a706ec2ae881704143031dd504622be45f5dea368');
const revisions = fixes(anchor).slice(14, 74).reverse();
assert.equal(new Set(revisions).size, 60);
const arms = Object.keys(plan.arms);
const rows = revisions.map((rev, index) => {
  const data = snapshot(rev);
  assert(data.sources.length && data.tests.length >= 2 && data.history.length);
  const order = rank(data);
  for (const arm of arms) {
    assert.deepEqual([...order[arm]].sort(), [...data.tests].sort());
  }
  const supported = data.history.some(change =>
    change.some(path => data.sources.includes(path)) && change.some(path => data.tests.includes(path)));
  const truth = labels(rev);
  const modified = truth.filter(([op]) => op === 'M').map(([, path]) => path);
  assert(modified.every(path => data.tests.includes(path)));
  const task = plan.tasks[index];
  if (process.argv.includes('--trace')) {
    console.log(task, rev.slice(0, 8), order.path[0], order.history[0], modified.join(','));
  }
  return {
    n: data.tests.length, multi: data.sources.length > 1, supported,
    added: truth.filter(([op]) => op === 'A').length, targets: modified.length,
    first: arm => hits(order[arm], truth), two: arm => hits(order[arm], truth, 2),
    keepFirst: arm => hits([...new Set([order[arm][0], ...order.history])], truth, 2)
  };
});
const outcomes = jobs.map(job => ({
  ...job, usd: 0, mark: rows[plan.tasks.indexOf(job.task)].first(job.arm) ? 'P' : 'F'
}));
const result = score(plan, { date: '2026-12-27', outcomes, planHash });
const sum = f => rows.reduce((s, r, i) => s + Number(f(r, i)), 0);
const population = {
  multi: sum(r => r.multi), supported: sum(r => r.supported),
  noModified: sum(r => !r.targets), modified: sum(r => r.targets), added: sum(r => r.added)
};
const metrics = {};
for (const arm of arms) {
  const first = sum(r => r.first(arm));
  metrics[arm] = {
    first, early: sum((r, i) => i < 30 && r.first(arm)), late: sum((r, i) => i >= 30 && r.first(arm)),
    multi: sum(r => r.multi && r.first(arm)), two: sum(r => r.two(arm) > 0),
    missedOne: population.modified - first, missedTwo: population.modified - sum(r => r.two(arm)),
    randomSecond: +sum(r => r.first(arm) || r.targets / (r.n - 1)).toFixed(3),
    historyGains: sum(r => r.first('history') && !r.first(arm)),
    historyLosses: sum(r => !r.first('history') && r.first(arm))
  };
}
const { history, path, ...rest } = metrics;
const controls = [path, ...Object.values(rest)];
const better = controls.every(c => history.first > c.first);
const advance = better && controls.every(c => history.two > c.two) &&
  history.first - path.first >= 6 && path.historyLosses < 4 &&
  history.early >= path.early && history.late >= path.late;
const decision = advance ? 'advance' : better ? 'hold' : 'retire';
// After scoring, ask whether preserving an existing first pick limits harm.
// Excluded from the plan and verdict.
const postHoc = {};
for (const arm of ['path', 'imports']) {
  postHoc[arm] = {
    two: sum(r => r.keepFirst(arm) > 0),
    missedTwo: population.modified - sum(r => r.keepFirst(arm)),
    gainsOverOriginalTwo: sum(r => !r.two(arm) && r.keepFirst(arm) > 0),
    lossesAgainstOriginalTwo: sum(r => r.two(arm) && !r.keepFirst(arm))
  };
}
const actual = { ...result, decision, population, metrics, postHoc };
if (process.argv.includes('--show')) console.log(JSON.stringify(actual, null, 2));
else if (!process.argv.includes('--trace')) {
  const { finding, next, ...expected } = load('result');
  assert.deepEqual(actual, expected);
  console.log(decision, finding, next);
}
