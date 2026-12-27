import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { cases, rows, grade } from './cases.mjs';
import { mixed } from './mixed.mjs';
import './recovery.mjs';
import { fixture, replay } from './replay.mjs';

const read = file => readFileSync(new URL(file, import.meta.url));
const plans = ['sibling-pass', 'mixed-history'].map(id => JSON.parse(read('trials/' + id + '/plan.json')));
// The hook gained retained failures for truncated Bash output after registration.
// Check the original inputs and the hook used by every replay arm separately.
const hook = 'src/adapters/pi/pi-hooks.mjs';
const hookAt = revision => execFileSync('git', ['show', revision + ':' + hook], {
  cwd: new URL('../../../', import.meta.url),
});
const registered = hookAt('dd92b8dffc49196cc5f365890012dbdb0299967b');
const current = read('../../../' + hook);
assert.ok(current.equals(registered) || current.equals(hookAt('95a06297484646877d7dc09375ae389e5ede57de')),
  'Pi hook changed since the verified replay');
const inputs = [
  ['controllers.mjs', 'cases.mjs', 'replay.mjs', '../test-file-identity/identity.mjs'],
  ['recovery.mjs', 'mixed.mjs', 'saved.mjs'],
];
for (const [i, files] of inputs.entries()) {
  const hash = createHash('sha256');
  for (const file of files) hash.update(read(file));
  if (i === 0) hash.update(registered);
  assert.ok(plans[i].source.endsWith(hash.digest('hex')));
}
const hashes = ['c2ffb385d2e282edf1c9cd8ed5337035fc2de9bacba1713cb7168fc3743bd01a',
  'dd46249a7b6c3b03a2725f5422d57d03384b784648a31f6a5e5d8fbc18dfbc80'];
for (const [i, plan] of plans.entries()) {
  if (process.argv.includes('--mixed-only') && i === 0) continue;
  await run(plan, hashes[i], i === 0 ? cases : mixed);
}

async function run(plan, expectedHash, samples) {
  const { planHash, jobs } = assignments(plan);
  assert.equal(planHash, expectedHash);
  const date = new Date().toISOString().slice(0, 10);
  const traces = new Map();
  const outcomes = [];
  for (const job of jobs) {
    const sample = samples[job.task];
    if (!traces.has(job.task)) traces.set(job.task, fixture(sample));
    const messages = await replay(job, traces.get(job.task));
    const mark = grade(messages, sample.expected) ? 'P' : 'F';
    if (mark === 'F' && process.argv.includes('--details')) {
      console.error(job.model, job.task, job.arm, JSON.stringify(rows(messages)));
    }
    outcomes.push({ ...job, mark, usd: 0 });
  }
  const result = score(plan, { planHash, date, outcomes });
  if (process.argv.includes('--print')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const saved = JSON.parse(read('trials/' + plan.id + '/result.json'));
    assert.equal(saved.planHash, planHash);
    assert.deepEqual(saved.scores, result.scores);
    console.log('Reproduced', jobs.length, 'assignments across', traces.size, 'distinct scripts.');
  }
}
