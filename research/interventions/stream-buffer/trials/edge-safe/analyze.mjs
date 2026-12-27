import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../../../trials/paired.mjs';
import { matrix } from './replay.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const plan = read('plan.json');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'd5cff83bcc5def3a4627bad74ab7e7349dd4d12b1a982c9ee3d045a66aa66609');
const date = new Date().toISOString().slice(0, 10);
const rows = {};
for (const id of plan.tasks) rows[id] = await matrix(id);
const scores = metric => score(plan, { planHash, date, outcomes: jobs.map(job => ({
  ...job, usd: 0, mark: rows[job.task][job.arm][metric] ? 'P' : 'F',
})) });
const result = { ...scores('stored'), pointerScores: scores('visible').scores };
if (process.argv.includes('--print')) console.log(JSON.stringify(result, null, 2));
else {
  const saved = read('result.json');
  for (const key of ['planHash', 'scores', 'pointerScores']) assert.deepEqual(result[key], saved[key]);
  console.log('Reproduced', jobs.length, 'stored artifacts and matching preview scores.');
}
