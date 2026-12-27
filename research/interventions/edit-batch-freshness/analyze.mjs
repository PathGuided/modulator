import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collect } from './check.mjs';
import { trials } from './cases.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/delivery/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '180f129d1b21f270fd92b1e84043f6c48d71cf986109c58d6c85d3fa106b379e');
assert.deepEqual(Object.keys(trials), plan.tasks);
function replay() {
  const date = new Date().toISOString().slice(0, 10);
  const data = collect('delivery');
  const outcomes = jobs.map(job => ({ ...job, mark: data[job.task][job.arm].mark, usd: 0 }));
  const result = score(plan, { date, outcomes, planHash });
  for (const row of result.scores) {
    const rows = plan.tasks.map(task => data[task][row.arm]);
    for (const k of ['hits', 'need', 'bytes']) row[k] = rows.map(r => r[k]);
    for (const k of ['stale', 'resolved']) row[k] = plan.tasks.filter((_, i) => rows[i][k]);
  }
  return result;
}
const generate = process.argv.includes('--collect');
const result = generate ? replay() : read('result');
if (generate) console.log(JSON.stringify(result));
else summarize(plan, result);
if (process.argv.includes('--verify')) assert.deepEqual(replay().scores, result.scores);

const rows = Object.fromEntries(result.scores.map(row => [row.arm, row]));
const sum = xs => xs.reduce((acc, n) => acc + n, 0);
const passes = row => row.marks.split('P').length - 1;
const { refresh, stock, invalidate, split } = rows;
for (const row of result.scores) {
  assert.deepEqual(row.need, stock.need);
  const marks = plan.tasks.map((task, i) => {
    assert(row.bytes[i] >= 0 && row.bytes[i] <= stock.bytes[i]);
    assert(row.hits[i] >= 0 && row.hits[i] <= stock.need[i]);
    return row.hits[i] === row.need[i] && !row.stale.includes(task) && !row.resolved.includes(task) ? 'P' : 'F';
  });
  assert.equal(row.marks, marks.join(''));
  console.log(row.arm, row.marks, passes(row), sum(row.hits), sum(row.need), sum(row.bytes), row.stale, row.resolved);
}
const lost = row => plan.tasks.filter((_, i) => row.marks[i] === 'P' && refresh.marks[i] === 'F');
const clears = [stock, invalidate, split].every(row => passes(refresh) >= passes(row) + 2);
const advance = clears && !lost(stock).length && !lost(invalidate).length && !refresh.resolved.length;
const decision = refresh.stale.length || passes(refresh) < passes(invalidate) ? 'retire' : advance ? 'advance' : 'hold';
console.log(decision, 'losses against stock', lost(stock), 'against invalidation', lost(invalidate));
if (!generate) assert.equal(result.decision, decision);
