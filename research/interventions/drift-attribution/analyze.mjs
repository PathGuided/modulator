import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assignments, score } from '../../trials/paired.mjs';
import { episode } from './fixture.mjs';
import { policies } from './policies.mjs';
import { scenarios } from './scenarios.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const plan = JSON.parse(read('trials/git-snapshot/plan.json'));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '163c06ca6a143f23c6c54e931da4494b13037e6b46aca095757bd3e8b7522b29');
const digest = createHash('sha256');
for (const file of ['fixture.mjs', 'policies.mjs', 'scenarios.mjs']) digest.update(read(file));
assert.ok(plan.source.endsWith(digest.digest('hex')));
assert.deepEqual(Object.keys(scenarios), plan.tasks);

const trials = Object.fromEntries(plan.tasks.map(task => [task, episode(scenarios[task])]));
const indistinguishable = [['stable', 'ignored'], ['generated', 'ignored-generated']]
  .filter(([a, b]) => isDeepStrictEqual(trials[a].observed, trials[b].observed)
    && trials[a].rescues !== trials[b].rescues);
const errors = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, { wrong: [], missed: [] }]));
const outcomes = jobs.map(job => {
  const { observed, rescues } = trials[job.task];
  const namesEdit = policies[job.arm](observed);
  const mark = namesEdit === rescues ? 'P' : 'F';
  if (mark === 'F') errors[job.arm][namesEdit ? 'wrong' : 'missed'].push(job.task);
  return { ...job, mark, usd: 0 };
});
const date = new Date().toISOString().slice(0, 10);
const result = { ...score(plan, { planHash, date, outcomes }), indistinguishable, errors };
if (process.argv.includes('--check')) {
  const saved = JSON.parse(read('trials/git-snapshot/result.json'));
  for (const key of ['planHash', 'scores', 'indistinguishable', 'errors']) assert.deepEqual(saved[key], result[key]);
  console.log('Reproduced', jobs.length, 'decisions across', plan.tasks.length, 'episodes.');
} else {
  console.log(JSON.stringify(result, null, 2));
}
