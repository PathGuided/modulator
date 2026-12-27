import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assignments, score } from '../../trials/paired.mjs';
import { panel, workspace, grade } from './fixture.mjs';
import { run } from './host.mjs';
import plan from './trials/parse/plan.json' with { type: 'json' };

const read = name => JSON.parse(readFileSync(new URL('./trials/parse/' + name, import.meta.url)));
const { jobs, planHash } = assignments(plan);
const { date, planHash: saved, rows } = read('observations.json');
assert.equal(planHash, saved);
assert.equal(rows.length * plan.repeats, jobs.length);
const row = (task, arm) => rows.find(r => r.task === task && r.arm === arm);
const truth = Object.fromEntries(plan.tasks.map(task =>
  [task, workspace(panel[task], (_, expected) => expected)]));
const pass = (task, arm) => grade(truth[task], row(task, arm).found) === 'P';

const outcomes = jobs.map(job => {
  const { task, arm, repeat } = job;
  const { found, timings } = row(task, arm);
  assert.equal(found.fallbacks, 0);
  assert.equal(timings.length, plan.repeats);
  assert.ok(timings.every(t => t > 0));
  if (repeat === 1 && process.argv.includes('--replay')) {
    const fresh = workspace(panel[task], state => run(state, arm));
    assert.deepEqual({ ...fresh, elapsedMs: undefined }, { ...found, elapsedMs: undefined });
  }
  return { ...job, mark: grade(truth[task], found), usd: 0, elapsedMs: timings[repeat - 1] };
});
const result = score(plan, { date, planHash, outcomes });
const gains = (a, b) => plan.tasks.filter(t => pass(t, a) && !pass(t, b)).length;
const totals = {};
for (const { arm, elapsedMs } of result.scores) {
  const times = outcomes.filter(o => o.arm === arm).map(o => o.elapsedMs).sort((a, b) => a - b);
  const stats = totals[arm] = {
    meanMs: +(elapsedMs / times.length).toFixed(2),
    p95Ms: +times[Math.ceil(times.length * 0.95) - 1].toFixed(2),
    calls: 0, extra: 0, missed: 0, gains: gains(arm, 'stock'), losses: gains('stock', arm), intact: true,
  };
  for (const t of plan.tasks) {
    const { found } = row(t, arm);
    stats.calls += found.calls * plan.repeats;
    stats.extra += found.syntax.filter(p => !truth[t].syntax.includes(p)).length;
    stats.missed += truth[t].syntax.filter(p => !found.syntax.includes(p)).length;
    for (const field of ['tests', 'imports']) {
      if (!isDeepStrictEqual(found[field], row(t, 'stock').found[field])) stats.intact = false;
    }
  }
}
const { batch, all } = totals;
const qualify = batch.gains >= 3 && gains('batch', 'pair') >= 2 &&
  plan.tasks.every(t => pass(t, 'batch') && row(t, 'batch').found.calls === 1) &&
  batch.meanMs < 100 && batch.meanMs < all.meanMs;
const decision = !batch.intact || batch.losses ? 'retire' : qualify ? 'advance' : 'hold';
console.table(totals);
console.log(decision, 'gains vs pair', gains('batch', 'pair'));
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...result, totals }));
else {
  const expected = read('result.json');
  assert.equal(expected.byModel['offline/node'].decision, decision);
  assert.deepEqual(expected.scores, result.scores);
  assert.deepEqual(expected.totals, totals);
  assert.equal(expected.planHash, planHash);
  assert.equal(expected.date, date);
}
