import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { select, nearby } from './data.mjs';
import { arms, replay } from './replay.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/windows/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '4f36af1eed26d3f0d995f6024be2f31e98397cf20f1cd7171ee725c9115ad4ec');
assert.deepEqual(arms, Object.keys(plan.arms));
const files = [...select()];
const cases = plan.tasks.map(task => files.find(f => f.rev === task));
assert.equal(new Set(cases.map(c => c.path)).size, cases.length);
const records = {}, outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  const i = plan.tasks.indexOf(task);
  if (!records[task]) {
    const stress = nearby(cases[i], i % 2 === 0);
    assert(stress);
    records[task] = { natural: await replay(cases[i]), stress: await replay(stress), side: stress.side };
  }
  const { natural, stress } = records[task];
  const mark = [natural, stress].every(r => r.observations[arm].mark === 'P') ? 'P' : 'F';
  outcomes.push({ ...job, mark, usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
result.sides = plan.tasks.map(t => records[t].side);
for (const key of ['natural', 'stress']) {
  const rows = plan.tasks.map(t => records[t][key]);
  result[key] = { sites: rows.map(r => r.count), stockOverlaps: rows.filter(r => r.overlap).length };
  for (const score of result.scores) {
    const data = rows.map(r => r.observations[score.arm]);
    const sum = field => data.reduce((n, d) => n + d[field], 0);
    score[key] = { marks: data.map(d => d.mark).join(''), offered: sum('changed'),
      sites: sum('supported'), source: sum('exposed'), bytes: sum('bytes') };
  }
}
const [stock, symmetric, shortest] = result.scores;
const passes = row => row.marks.split('P').length - 1;
const source = row => row.natural.source + row.stress.source;
const losses = plan.tasks.filter((_, i) => stock.marks[i] === 'P' && shortest.marks[i] === 'F');
const gain = passes(shortest) - passes(stock);
const decision = losses.length || gain <= 0 ? 'retire' : gain >= 4 && passes(shortest) >= passes(symmetric) + 2
  && source(shortest) < source(stock) ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, result.scores.map(passes));
}
