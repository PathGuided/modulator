import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { grade, sibling, target } from './grade.mjs';

export const read = file => JSON.parse(readFileSync(new URL('./trials/slice-replay/' + file, import.meta.url)));
const plan = read('plan.json');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'fb356b84828cd4cef72038094db5702e3508d4a43aaf0fd6cb244d617dda9eaa');
export const tasks = plan.tasks;

// Save exact excerpt identities in rendering order without repeating source.
const names = new Map([['units', sibling], ['quota20', target(20)], ['quota25', target(25)]]);
export function encode(entries) {
  const codes = new Map([...names].map(([name, body]) => [body, name]));
  return entries.map(entry => {
    assert.ok(codes.has(entry), 'Unknown excerpt');
    return codes.get(entry);
  }).join(' ');
}

export function analyze(excerpts) {
  const outcomes = jobs.map(job => {
    const values = excerpts[job.task][job.arm].split(' ').filter(Boolean);
    assert.ok(values.every(v => names.has(v)));
    return { ...job, usd: 0, mark: grade(job.task, values.map(v => names.get(v))) };
  });
  const result = score(plan, { planHash, date: '2026-12-27', outcomes });
  const [stock, ...filters] = result.scores;
  const comparisons = filters.map(({ arm, marks }) => {
    const gains = tasks.filter((_, i) => stock.marks[i] === 'F' && marks[i] === 'P');
    const losses = tasks.filter((_, i) => stock.marks[i] === 'P' && marks[i] === 'F');
    const decision = gains.length >= 2 && !losses.length ? 'advance' : gains.length ? 'hold' : 'retire';
    return { arm, gains, losses, decision };
  });
  const { decision } = comparisons.find(row => row.arm === plan.primary[1]);
  return { ...result, excerpts, comparisons, decision };
}

if (import.meta.main) {
  const { finding, next, ...saved } = read('result.json');
  assert.deepEqual(analyze(saved.excerpts), saved);
  console.table(saved.excerpts);
  console.log(saved.comparisons, finding, next);
}
