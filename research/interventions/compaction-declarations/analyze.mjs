import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { grade } from './calibration.mjs';

export const read = name => JSON.parse(readFileSync(new URL('./trials/owner-source/' + name, import.meta.url)));
const plan = read('plan.json');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '8b9808b16ead7fa775913f602fb2a47a5eb04f2107777121dd68a88f96622659');
export const tasks = plan.tasks;

export function analyze(receipts) {
  const outcomes = jobs.map(job => {
    const row = receipts[job.task];
    return { ...job, usd: 0, mark: grade(row.expected, row[job.arm]) };
  });
  const result = score(plan, { planHash, date: '2026-12-27', outcomes });
  const row = arm => result.scores.find(s => s.arm === arm).marks;
  const stock = row('stock'), version = row('version');
  const comparisons = ['declaration', 'closure', 'resolved'].map(arm => {
    const marks = row(arm);
    const gains = tasks.filter((_, i) => version[i] === 'F' && marks[i] === 'P');
    const losses = tasks.filter((_, i) => version[i] === 'P' && marks[i] === 'F');
    const stockLosses = tasks.filter((_, i) => stock[i] === 'P' && marks[i] === 'F');
    const incorrect = tasks.filter(t => receipts[t][arm].split(' ').some(v => !receipts[t].expected.split(' ').includes(v)));
    const advance = gains.length >= 3 && !losses.length && !stockLosses.length && !incorrect.length;
    return { arm, gains, losses, stockLosses, incorrect, decision: advance ? 'advance' : gains.length ? 'hold' : 'retire' };
  });
  const { decision } = comparisons.find(c => c.arm === plan.primary[1]);
  return { ...result, receipts, comparisons, decision };
}

if (import.meta.main) {
  const { finding, next, ...saved } = read('result.json');
  assert.deepEqual(analyze(saved.receipts), saved);
  console.table(saved.receipts);
  console.log(saved.comparisons, finding, next);
}
