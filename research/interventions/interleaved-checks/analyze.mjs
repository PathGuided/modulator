import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { grade, scenarios } from './scenarios.mjs';
import { replay } from './replay.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const plan = JSON.parse(read('trials/suite-edits/plan.json'));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '16e16eedb069d19a135855de7d456a243710c029f636ae2e85b3857ce0622c11');
const hash = createHash('sha256');
for (const file of ['controllers.mjs', 'replay.mjs', 'scenarios.mjs']) hash.update(read(file));
assert.ok(plan.source.endsWith(hash.digest('hex')));
const date = new Date().toISOString().slice(0, 10);
const outcomes = [];
for (const job of jobs) {
  const { steps, expected } = scenarios[job.task];
  const delivered = await replay({ ...job, steps });
  const mark = grade(delivered, expected) ? 'P' : 'F';
  if (mark === 'F') console.log(job.model, job.arm, job.task, delivered.map(d => d.at));
  outcomes.push({ ...job, mark, usd: 0 });
}
const result = score(plan, { planHash, date, outcomes });
if (process.argv.includes('--check')) {
  const saved = JSON.parse(read('trials/suite-edits/result.json'));
  assert.equal(saved.planHash, planHash);
  assert.deepEqual(saved.scores, result.scores);
  console.log('Reproduced', jobs.length, 'paired assignments.');
} else {
  console.log(JSON.stringify(result, null, 2));
}
