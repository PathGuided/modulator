import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cases } from './fixtures.mjs';
import { grade, capture } from './grade.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/handoff/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '22bb597548ce242d2efa17bbcca81fdf07c224b153a818e8fdc9fa7c2455c41d');
assert.deepEqual(Object.keys(cases), plan.tasks);
const sum = xs => xs.reduce((s, x) => s + x, 0);
const top = xs => xs.filter(x => x === 1).length;

function replay() {
  const date = new Date().toISOString().slice(0, 10);
  const groups = new Map();
  // Each arm has its own module graph. Session state and Git trees are
  // recreated on every task, with no model sampling or shared mutable data.
  const outcomes = jobs.map(job => {
    if (!groups.has(job.arm)) groups.set(job.arm, capture(job.arm, 'trial'));
    const { rank, bytes } = grade(cases[job.task], groups.get(job.arm)[job.task], job.arm);
    return { ...job, rank, bytes, mark: rank ? 'P' : 'F', usd: 0 };
  });
  const report = score(plan, { planHash, outcomes, date });
  for (const row of report.scores) {
    const data = plan.tasks.map(task => outcomes.find(o => o.arm === row.arm && o.task === task));
    row.ranks = data.map(o => o.rank);
    row.bytes = data.map(o => o.bytes);
  }
  return report;
}

const generate = process.argv.includes('--collect');
const result = generate ? replay() : read('result');
if (generate) console.log(JSON.stringify(result));
else summarize(plan, result);
if (process.argv.includes('--verify')) assert.deepEqual(replay().scores, result.scores);
const rows = Object.fromEntries(result.scores.map(row => [row.arm, row]));
for (const row of result.scores) {
  assert.equal(row.ranks.map(n => n ? 'P' : 'F').join(''), row.marks);
  assert(row.ranks.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 20));
  assert.equal(row.bytes.length, plan.tasks.length);
  assert(row.bytes.every(n => Number.isSafeInteger(n) && n > 0));
  console.log(row.arm, row.marks, row.ranks.filter(Boolean).length, top(row.ranks), sum(row.bytes));
}
const { signal, distance, alphabetical } = rows;
const passes = row => row.ranks.filter(Boolean).length;
const delta = passes(distance) - passes(signal);
const gains = plan.tasks.filter((_, i) => distance.ranks[i] && !signal.ranks[i]);
const losses = plan.tasks.filter((_, i) => !distance.ranks[i] && signal.ranks[i]);
const advance = delta >= 2 && !losses.length && sum(distance.bytes) < sum(signal.bytes) &&
  passes(distance) >= passes(alphabetical) && top(distance.ranks) > top(alphabetical.ranks);
const expected = delta < 0 ? 'retire' : advance ? 'advance' : 'hold';
console.log(expected, 'gains', gains.join(','), 'losses', losses.join(','));
if (!generate) assert.equal(result.decision, expected);
