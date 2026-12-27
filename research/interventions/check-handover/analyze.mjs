import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, grade } from './policy.mjs';
import { changes } from './cases.mjs';
import { pair } from './probe.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/handover/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '960d3dd7004817d1ecd2cc82e1ef41f1996e599baa5c92e5aed3962fac5c2b65');
assert.deepEqual(plan.tasks, Object.keys(changes));
assert.deepEqual(arms, Object.keys(plan.arms));
const data = new Map(), outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  if (!data.has(task)) data.set(task, await pair(task, changes[task]));
  const correct = data.get(task).every(row => grade(Boolean(row.cues[arm]), row) === 'P');
  outcomes.push({ ...job, mark: correct ? 'P' : 'F', usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const rows = plan.tasks.flatMap(t => data.get(t));
const shifted = rows.filter((_, i) => i % 2);
const bits = fn => shifted.map(r => Number(fn(r))).join('');
result.shifted = { refused: bits(row => row.refused), compilerFailed: bits(row => row.broken) };
for (const entry of result.scores) {
  const ask = r => Boolean(r.cues[entry.arm]);
  entry.shiftedRequests = bits(ask);
  entry.requests = rows.filter(ask).length;
  entry.bytes = rows.reduce((n, row) => n + Buffer.byteLength(row.cues[entry.arm]), 0);
  entry.redundant = rows.filter(r => ask(r) && !r.refused && !r.broken).length;
  entry.early = rows.filter(r => !ask(r) && r.refused).length;
  entry.compilerMisses = rows.filter(r => !ask(r) && r.broken).length;
}
const [stock, , patch, stack] = result.scores;
const passes = row => row.marks.split('P').length - 1;
const losses = plan.tasks.filter((_, i) => stock.marks[i] === 'P' && stack.marks[i] === 'F');
const gain = passes(stack) - passes(stock);
const missed = rows.some(r => r.broken && r.cues.patch && !r.cues.stack);
const decision = missed || gain <= 0 ? 'retire' : !losses.length && !stack.compilerMisses && !stack.early &&
  gain >= 4 && passes(stack) - passes(patch) >= 2 ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...result, decision }, null, 2));
else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, result.scores.map(passes));
}
