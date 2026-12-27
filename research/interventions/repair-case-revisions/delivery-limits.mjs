// Does an extra recovery spend a slot needed for a later direct regression?
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assignments, score } from '../../trials/paired.mjs';
import { rows } from './cases.mjs';
import './recovery.mjs';
import { fixture, replay } from './replay.mjs';

const test = (pkg, exit = 0) => ({ command: `node --test --test-reporter=spec ${pkg}/take.test.mjs`, exit });
const breakLimit = (pkg, expr = 'Math.max(0, n)') => ({ pkg, expr });
const traced = fixture({ steps: [
  test('audit'), test('shop'), breakLimit('shop'), test('bulk'), test('shop', 1),
  breakLimit('bulk'), test('bulk', 1), breakLimit('bulk', 'n'), test('bulk', 1),
  breakLimit('audit'), test('audit', 1),
] });
const start = traced.slice(0, 5);
const end = traced.slice(-2);
const direct = ['audit/take.mjs', 'audit limit', 'audit limit'];
const traces = {
  spaced: [...start, ...end],
  cooldown: [...start, end.flat()],
  'session-cap': traced,
};
const read = id => JSON.parse(readFileSync(new URL('trials/direct-alerts/' + id + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '744f0fe7cf116e394c9bc6113eca3c0fb1c560a677ed3c6d1358f1f4acbd79d1');
const outcomes = [];
for (const job of jobs) {
  const turns = traces[job.task];
  const warnings = rows(await replay(job, turns));
  const delivered = warnings.some(([turn, entries]) =>
    turn === turns.length && entries.some(entry => isDeepStrictEqual(entry, direct)));
  if (job.arm === 'recovery') {
    assert.deepEqual(warnings[0], [5, [['', 'order limit', 'order limit']]]);
  }
  outcomes.push({ ...job, mark: delivered ? 'P' : 'F', usd: 0 });
  if (process.argv.includes('--details')) {
    console.log(job.model, job.task, job.arm, warnings.map(([turn]) => turn));
  }
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const saved = read('result');
assert.equal(saved.planHash, planHash);
assert.deepEqual(result.scores, saved.scores);
console.log('Reproduced the three direct-alert checks for both Pi policies.');
