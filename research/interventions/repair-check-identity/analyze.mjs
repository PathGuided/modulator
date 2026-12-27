import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { grade, scenarios } from './scenarios.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/paired-commands/' + file, import.meta.url)));
const plan = read('plan.json');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '495a51d240f9458f598b9e06073047f2ef95bc1eb9c20a428979969b1dd1bc6f');
assert.deepEqual(plan.tasks, scenarios.map(s => s.id));

export function analyze(alerts) {
  const outcomes = jobs.map(job => ({
    ...job, usd: 0,
    mark: grade(scenarios.find(s => s.id === job.task), alerts[job.task][job.arm]),
  }));
  const result = score(plan, { planHash, date: '2026-12-27', outcomes });
  const [base, alt] = result.scores.map(row => [...row.marks]);
  const gains = plan.tasks.filter((_, i) => base[i] === 'F' && alt[i] === 'P');
  const losses = plan.tasks.filter((_, i) => base[i] === 'P' && alt[i] === 'F');
  const decision = gains.length >= 2 && !losses.length ? 'advance' : gains.length ? 'hold' : 'retire';
  return { ...result, alerts, gains, losses, decision };
}

if (import.meta.main) {
  const { finding, next, ...saved } = read('result.json');
  assert.deepEqual(analyze(saved.alerts), saved);
  console.table(saved.alerts);
  console.log(saved.decision, finding, next);
}
