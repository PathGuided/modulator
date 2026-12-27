import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { search, compare } from './grade.mjs';
import { arms } from './preview.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/source/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '2f4abe369a180b734a6ae9159530c48c8d26086232eb7282057ed7726138c750');
assert.deepEqual(Object.keys(plan.arms), arms);
assert.equal(plan.tasks.length, plan.cases.length);
const rows = [];
for (const spec of plan.cases) rows.push(await compare(search(spec)));
const outcomes = jobs.map(job => ({
  ...job, usd: 0, mark: rows[plan.tasks.indexOf(job.task)].scores[job.arm].mark,
}));
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
result.routes = rows.map(row => row.route);
result.hits = rows.map(row => row.hits);
result.possible = rows.map(row => row.scores.stock.possible);
const sum = list => list.reduce((a,b) => a + b, 0);
const passes = row => [...row.marks].filter(c => c === 'P').length;
console.error('Total matching rows and possible triples', sum(result.hits), sum(result.possible));
for (const score of result.scores) {
  const metrics = ['count', 'files', 'triples', 'lost', 'gained', 'added'];
  for (const key of metrics) score[key] = rows.map(row => row.scores[score.arm][key]);
  console.error(score.arm, score.marks, passes(score), metrics.map(key => key + '=' + sum(score[key])).join(' '));
}
const [stock, fill, windows, hits] = result.scores;
const gain = passes(hits) - passes(stock);
const triples = row => sum(row.triples) - sum(stock.triples);
const advance = gain >= 3 && passes(hits) > Math.max(passes(fill), passes(windows)) &&
  sum(hits.added) <= rows.length * 180 && triples(hits) * 2 >= triples(windows);
const decision = gain <= 0 ? 'retire' : advance ? 'advance' : 'hold';
console.error('decision', decision);
if (process.argv.includes('--report')) console.log(JSON.stringify(result));
else {
  const saved = read('result');
  summarize(plan, saved);
  const { decision: expected, finding, next, ...evidence } = saved;
  assert.equal(decision, expected);
  assert.deepEqual(evidence, result);
}
