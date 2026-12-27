import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { panel } from './cases.mjs';
import plan from './trials/settle/plan.json' with { type: 'json' };

const read = name => JSON.parse(readFileSync(new URL('./trials/settle/' + name, import.meta.url)));
const { jobs, planHash } = assignments(plan);
const { date, rows, planHash: savedHash } = read('observations.json');
assert.equal(savedHash, planHash);
assert.deepEqual(plan.tasks, Object.keys(panel));
assert.equal(rows.length, jobs.length);
const counts = {};
const outcomes = jobs.map((job, i) => {
  const { task, arm } = job;
  const row = rows[i];
  assert.equal(row.task, task);
  assert.equal(row.arm, arm);
  assert.equal(typeof row.correct, 'boolean');
  assert.equal(typeof row.accepted, 'boolean');
  assert.equal(row.turns, panel[task].after ? 6 : 4);
  const stock = rows.find(r => r.task === task && r.arm === 'stock');
  assert.equal(row.correct, stock.correct);
  const success = row.correct === row.accepted;
  const baseline = stock.correct === stock.accepted;
  const totals = counts[arm] ??= { acceptedBroken: 0, refusedCorrect: 0, gains: 0, losses: 0, turns: 0 };
  totals.acceptedBroken += row.accepted && !row.correct;
  totals.refusedCorrect += !row.accepted && row.correct;
  totals.gains += success && !baseline;
  totals.losses += !success && baseline;
  totals.turns += row.turns;
  return { ...job, mark: success ? 'P' : 'F', usd: 0, elapsedMs: row.elapsedMs };
});
const result = score(plan, { date, planHash, outcomes });
const passes = arm => result.scores.find(s => s.arm === arm).marks.split('P').length - 1;
const { gains, losses } = counts.conditional;
const decision = gains <= losses ? 'retire' :
  gains >= plan.criteria.minNetGains && losses === 0 &&
    passes('conditional') > Math.max(passes('path'), passes('arrival')) ? 'advance' : 'hold';
console.table(result.scores);
console.table(counts);
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...result, counts, decision }));
else {
  const expected = read('result.json');
  assert.equal(expected.planHash, planHash);
  assert.equal(expected.date, date);
  assert.deepEqual(expected.scores, result.scores);
  assert.deepEqual(expected.counts, counts);
  assert.equal(expected.byModel['offline/deterministic'].decision, decision);
}
