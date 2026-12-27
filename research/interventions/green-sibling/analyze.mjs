import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assignments, score } from '../../trials/paired.mjs';
import { grade } from './replay.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const plan = JSON.parse(read('trials/commands/plan.json'));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '5fe738175a7b63084b1d57856d7f81e495133abaa40c51ce67a36056332792b0');
assert.ok(plan.source.endsWith(createHash('sha256').update(read('replay.mjs')).update(read('check.mjs')).digest('hex')));
const script = fileURLToPath(new URL('replay.mjs', import.meta.url));
const counts = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, { turns: 0, badReviews: 0, falseStops: 0 }]));
const outcomes = jobs.map(job => {
  const run = JSON.parse(execFileSync(process.execPath, [script, job.arm, job.task], { encoding: 'utf8' }));
  const stats = counts[job.arm];
  stats.turns += run.turns;
  if (!run.healthy) stats.badReviews += run.reviews;
  if (run.healthy && run.outcome === 'blocked') stats.falseStops++;
  const mark = grade(run) ? 'P' : 'F';
  console.error(job.arm, job.task, mark, run.outcome, run.reviews);
  return { ...job, mark, usd: 0 };
});
console.error(counts);
const result = score(plan, { planHash, date: new Date().toISOString().slice(0, 10), outcomes });
if (process.argv.includes('--check')) {
  const saved = JSON.parse(read('trials/commands/result.json'));
  assert.equal(saved.planHash, planHash);
  assert.deepEqual(saved.scores, result.scores);
} else console.log(JSON.stringify(result, null, 2));
