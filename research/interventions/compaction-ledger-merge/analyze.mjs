import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { grade } from './grade.mjs';

export const read = file => JSON.parse(readFileSync(new URL('trials/repeated-reads/' + file, import.meta.url)));
const plan = read('plan.json');
const schedule = assignments(plan);
assert.equal(schedule.planHash, '474b3196f164b1dbd1e7181001ab11007847ce96a816e74988a3a112dcedb636');
export const { jobs } = schedule;

export function analyze(records) {
  const outcomes = jobs.map(job => ({ ...job, mark: grade(job.task, records[job.task][job.arm]), usd: 0 }));
  const scored = score(plan, { planHash: schedule.planHash, date: '2026-12-27', outcomes });
  const [base, merge] = scored.scores;
  const gains = plan.tasks.filter((_, i) => base.marks[i] === 'F' && merge.marks[i] === 'P');
  const losses = plan.tasks.filter((_, i) => base.marks[i] === 'P' && merge.marks[i] === 'F');
  const single = plan.tasks.every(id => records[id].merge.blocks === 1);
  const decision = gains.length >= 2 && !merge.marks.includes('F') && single ? 'advance' : gains.length ? 'hold' : 'retire';
  const chars = Object.fromEntries(scored.scores.map(({arm}) =>
    [arm, plan.tasks.reduce((sum, id) => sum + records[id][arm].chars, 0)]));
  return { ...scored, gains, losses, decision, chars };
}

if (import.meta.main) {
  const saved = read('result.json');
  const { decision, ...analysis } = analyze(saved.records);
  const { byModel, finding, next, records, ...result } = saved;
  assert.deepEqual(analysis, result);
  assert.equal(byModel[plan.models[0]].decision, decision);
  console.log(analysis, decision);
}
