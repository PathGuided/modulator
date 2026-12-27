import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './policy.mjs';
import { histories } from './histories.mjs';
import plan from './trials/reversals/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '475385c4450c89eaccfc972126a1a1f2e816d3f5d4033cdb579b403c4715f88d');
const read = file => readFileSync(new URL(file, import.meta.url));
for (const [file, hash] of Object.entries(plan.sha256)) assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
assert.deepEqual(arms, Object.keys(plan.arms));
assert.deepEqual(Object.keys(histories), plan.tasks);
const run = process.argv.includes('--run');
const saved = run ? null : JSON.parse(read('trials/reversals/result.json'));
const build = run ? (await import('./build.mjs')).build : null;
const totals = Object.fromEntries(arms.map(arm => [arm, { correct: 0, lost: 0, unsafe: 0 }]));
const outcomes = [], traces = {};
for (const [task, history] of Object.entries(histories)) {
  const row = traces[task] = run ? await build(history) : saved.traces[task];
  assert.equal(row.completeInspection, history[0]);
  assert.equal(row.reviews, Number(row.stock));
  assert.ok(row.queries >= 0 && row.queries <= 4);
  for (const arm of arms) {
    assert.equal(typeof row[arm], 'boolean');
    assert(!row.stock || row[arm]);
    const correct = row.completeInspection === row[arm];
    totals[arm].correct += Number(correct);
    totals[arm].lost += Number(!correct && !row[arm]);
    totals[arm].unsafe += Number(!correct && row[arm]);
    outcomes.push({ model: plan.models[0], task, repeat: 1, arm, usd: 0, mark: correct ? 'P' : 'F' });
  }
  console.error(task, arms.map(a => Number(row[a])).join(''), Number(row.completeInspection), row.queries, row.ms ?? 0);
}
assert.equal(outcomes.length, jobs.length);
const { stock, both, net, success } = totals;
// Every policy keeps stock acceptances. Only additional unsafe credit retires
// the fallback, while any unsafe credit (including inherited) bars advancement.
const decision = both.unsafe > stock.unsafe || both.correct <= stock.correct ? 'retire' :
  both.unsafe === 0 && both.correct - stock.correct >= 3 && both.correct > Math.max(net.correct, success.correct) ? 'advance' : 'hold';
const report = score(plan, { planHash, outcomes, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
console.error({ decision, totals });
if (saved) {
  assert.deepEqual(report.scores, saved.scores);
  assert.deepEqual(totals, saved.totals);
  assert.equal(decision, saved.decision);
  summarize(plan, saved);
} else console.log(JSON.stringify({ ...report, decision, totals, traces }, null, 2));
