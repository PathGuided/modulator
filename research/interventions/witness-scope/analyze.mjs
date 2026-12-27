import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { arms, grade, standard } from './grade.mjs';
import plan from './trials/sequential/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '1edce068473b5e5eb72e82c04252f0d5b81b66a2dd19e2363cfaf4d4c33ff3cc');
const read = file => readFileSync(new URL(file, import.meta.url));
for (const [file, hash] of Object.entries(plan.sha256)) assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
assert.deepEqual(Object.keys(cases), plan.tasks);
assert.deepEqual(arms, Object.keys(plan.arms));
const run = process.argv.includes('--run');
const saved = run ? null : JSON.parse(read('trials/sequential/result.json'));
const probe = run ? (await import('./probe.mjs')).probe : null;
const totals = Object.fromEntries(arms.map(arm => [arm, { correct: 0, misses: 0, alarms: 0, replays: 0 }]));
const outcomes = [], traces = {};
for (const [task, spec] of Object.entries(cases)) {
  const row = traces[task] = run ? await probe(spec) : saved.traces[task];
  const grades = grade(row);
  assert.equal(row.replayPassed, standard(row.finalPrices) && (!spec.strict || row.finalPrices[1] === 5));
  assert.deepEqual(row.replays, [spec.rejectFirst ? 0 : 1, spec.retry ? 2 : Number(Object.keys(spec.second).length !== 0)]);
  for (const arm of arms) {
    const { mark, miss, alarm, replay } = grades[arm];
    totals[arm].correct += Number(mark === 'P');
    totals[arm].misses += Number(miss);
    totals[arm].alarms += Number(alarm);
    totals[arm].replays += Number(replay);
    outcomes.push({ model: plan.models[0], task, repeat: 1, arm, usd: 0, mark });
  }
  console.error(task, row.earlierPrices, row.finalPrices, arms.map(arm => grades[arm].mark).join(''));
}
const { stock, revision } = totals;
const gains = stock.misses - revision.misses;
const decision = revision.misses || revision.correct <= stock.correct ? 'retire' :
  gains >= 3 && revision.alarms <= 1 ? 'advance' : 'hold';
assert.equal(outcomes.length, jobs.length);
const report = score(plan, { planHash, outcomes, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
console.error({ decision, totals });
if (saved) {
  assert.deepEqual(report.scores, saved.scores);
  assert.deepEqual(totals, saved.totals);
  assert.equal(decision, saved.decision);
  summarize(plan, saved);
} else console.log(JSON.stringify({ ...report, decision, totals, traces }, null, 2));
