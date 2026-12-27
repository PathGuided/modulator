import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { isolated } from './guest.mjs';
import { models, panel, replay, scenarios } from './history.mjs';
import { correct } from './policy.mjs';

const read = file => readFileSync(new URL(file, import.meta.url));
const plan = JSON.parse(read('trials/partial/plan.json'));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'dfdf6e815647e59741aaf4b1bd084ea9952abfb5ab55e54bf5e5d347cd33c35c');
const digest = createHash('sha256');
for (const file of ['guest.mjs', 'history.mjs', 'policy.mjs']) digest.update(read(file));
assert(plan.source.endsWith(digest.digest('hex')));
assert.deepEqual(plan.models, models);
const cases = Object.fromEntries(panel.flatMap((group, i) => Object.entries(scenarios)
  .map(([key, steps]) => ['dev-go-' + (i + 1) + '-' + key, { group, steps }])));
assert.deepEqual(plan.tasks, Object.keys(cases));

async function collect(ctx) {
  const history = new Map();
  const key = job => job.model + ':' + job.task;
  for (const job of jobs) {
    if (history.has(key(job))) continue;
    const { group, steps } = cases[job.task];
    const row = await replay(ctx, group, steps, job.model);
    history.set(key(job), row);
    if (history.size % 12 === 0) console.error('Replayed', history.size, 'policy histories.');
  }
  const outcomes = jobs.map(job => {
    const { remaining, result } = history.get(key(job));
    return { ...job, mark: correct(result[job.arm], remaining) ? 'P' : 'F', usd: 0 };
  });
  const report = score(plan, { planHash, outcomes, date: '2026-12-27' });
  const counts = model => plan.tasks.map(task => history.get(key({ model, task })).remaining);
  report.remaining = counts(models[0]);
  assert.deepEqual(report.remaining, counts(models[1]));
  for (const row of report.scores) row.intervened = plan.tasks.map(task =>
    Number(history.get(key({ ...row, task })).result[row.arm])).join('');
  return report;
}
const fresh = process.argv.includes('--replay');
const result = fresh ? await isolated(collect) : JSON.parse(read('trials/partial/result.json'));
if (fresh) {
  console.log(JSON.stringify(result));
  const saved = JSON.parse(read('trials/partial/result.json'));
  assert.deepEqual(result.scores, saved.scores);
  assert.deepEqual(result.remaining, saved.remaining);
} else summarize(plan, result);
assert.equal(result.remaining.length, plan.tasks.length);
assert(result.remaining.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 183));
for (const model of models) {
  const outcomes = {};
  for (const row of result.scores.filter(r => r.model === model)) {
    assert.match(row.intervened, /^[01]{36}$/);
    const alarms = [...row.intervened].map(c => c === '1');
    const marks = alarms.map((flag, i) => correct(flag, result.remaining[i]) ? 'P' : 'F').join('');
    assert.equal(row.marks, marks);
    outcomes[row.arm] = {
      hits: alarms.filter((flag, i) => flag && result.remaining[i]).length,
      extra: alarms.filter((flag, i) => flag && !result.remaining[i]).length,
      passes: marks.split('P').length - 1,
      missed: plan.tasks.filter((_, i) => !alarms[i] && result.remaining[i]),
    };
  }
  const { stock, repeat, seen, current } = outcomes;
  const missed = current.missed.filter(id => !repeat.missed.includes(id));
  const gain = current.passes - stock.passes;
  const decision = gain <= 0 ? 'retire' : gain >= 4 && current.passes > Math.max(seen.passes, repeat.passes)
    && !missed.length ? 'advance' : 'hold';
  console.log(model, decision);
  for (const [arm, o] of Object.entries(outcomes)) console.log(arm, o.passes, 'passes', o.hits, 'hits',
    o.extra, 'unnecessary', o.missed.length, 'missed');
  console.log('Missed against repeat', missed);
  if (!fresh) assert.equal(result.byModel[model].decision, decision);
}
