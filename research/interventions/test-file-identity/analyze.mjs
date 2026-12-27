import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases, predict, replay } from './scenarios.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/configuration-switch/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '1c08d5bc5a6f1f0b021864537f3e15dada216fe701b4b86e84dd2010cd6bfff8');
assert.deepEqual(plan.tasks, cases.map(s => s.id));

export function evaluate() {
  // All four keys see exactly the same two results in each case.
  const histories = new Map();
  const decisions = {};
  const outcomes = jobs.map(job => {
    const scenario = cases.find(s => s.id === job.task);
    if (!histories.has(job.task)) histories.set(job.task, replay(scenario));
    const event = predict(job.arm, histories.get(job.task));
    (decisions[job.task] ??= {})[job.arm] = event;
    return { ...job, mark: event === scenario.expected ? 'P' : 'F', usd: 0 };
  });
  return { ...score(plan, { planHash, date: '2026-12-27', outcomes }), decisions };
}

export function verify() {
  const result = read('result');
  const { byModel, finding, next, ...record } = result;
  const rows = summarize(plan, result);
  assert.deepEqual(evaluate(), record);
  const [base, candidate] = plan.primary.map(arm => rows.find(row => row.arm === arm));
  const falseMatches = arm => cases.filter(s => s.expected === 'quiet' && result.decisions[s.id][arm] !== 'quiet');
  const newFalse = falseMatches(candidate.arm).some(s => result.decisions[s.id][base.arm] === 'quiet');
  const fixed = cases.filter(s => s.id.startsWith('fixed-')).every(s => result.decisions[s.id].directory === s.expected);
  const eligible = candidate.gains >= 2 && !candidate.losses && fixed &&
    !falseMatches(candidate.arm).length && candidate.passes > rows.find(r => r.arm === 'name').passes;
  assert.equal(byModel[plan.models[0]].decision, newFalse ? 'retire' : eligible ? 'advance' : 'hold');
  for (const row of rows) console.log(row.arm, row.passes, 'correct,', falseMatches(row.arm).length, 'false matches');
}

if (import.meta.main) {
  if (process.argv.includes('--print')) console.log(JSON.stringify(evaluate(), null, 2));
  else verify();
}
