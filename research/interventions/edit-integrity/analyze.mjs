import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { ids, task } from './cases.mjs';
import { replay } from './grade.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/native/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '5cd661db74e6f2cb3b32af26e8e7a57c52f62501d2ca559908a5ebae61af6e9a');
assert.deepEqual(ids, plan.tasks);
const outcomes = [];
for (const job of jobs) {
  const observation = await replay(task(job.task), job.arm);
  assert.equal(observation.statuses.length, 2);
  assert.equal(observation.statuses[0], 'accepted');
  outcomes.push({ ...job, ...observation, usd: 0 });
}

const result = score(plan, { date: '2026-12-27', planHash, outcomes });
for (const row of result.scores) {
  const rows = outcomes.filter(x => x.arm === row.arm);
  const tasks = test => ids.filter(id => rows.some(x => x.task === id && test(x)));
  row.wrongWrites = tasks(x => x.outcome === 'wrong-write');
  row.refusals = tasks(x => x.outcome === 'refused');
  row.retried = tasks(x => x.statuses.includes('retried'));
  row.nativeRefusals = tasks(x => x.statuses.includes('native-refusal'));
}
const [stock, strict, veto, retry] = result.scores;
const passes = row => row.marks.split('P').length - 1;
const beats = row => passes(retry) >= passes(row) + 2 &&
  ids.every((_, i) => row.marks[i] !== 'P' || retry.marks[i] === 'P');
result.decision = retry.wrongWrites.length || passes(retry) < passes(stock) ? 'retire'
  : [stock, strict, veto].every(beats) ? 'advance' : 'hold';
if (process.argv.includes('--collect')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, ...saved } = read('result');
  assert.deepEqual(result, saved);
  for (const r of result.scores) console.log(r.arm, r.marks, passes(r), 'passes', r.wrongWrites.length, 'wrong writes');
  console.log(result.decision);
}
