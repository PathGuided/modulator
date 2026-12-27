import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { tasks, history } from './history.mjs';
import { arms } from './detect.mjs';
import { replay } from './replay.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const plan = JSON.parse(read('trials/changelogs/plan.json'));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '513fd79de157a98d13b16748e2a9935fc06d7bfa05d318803d488d41530fb4b4');
const digest = createHash('sha256');
for (const file of ['history', 'detect', 'replay']) digest.update(read(file + '.mjs'));
assert(plan.source.endsWith(digest.digest('hex')));
assert.deepEqual(plan.tasks, tasks);
assert.deepEqual(arms, Object.keys(plan.arms));

async function collect() {
  const rows = {};
  const pairs = {};
  for (const task of new Set(jobs.map(job => job.task))) {
    const spec = history(task);
    const { flags, final, exact, oldHash, nowHash } = await replay(spec);
    const pair = task.slice(0, task.lastIndexOf('-'));
    if (pairs[pair]) assert.deepEqual(pairs[pair], [oldHash, nowHash]);
    pairs[pair] = [oldHash, nowHash];
    rows[task] = { flags, exact, lost: final !== spec.expected };
    console.error(task, 'read exact', exact, 'output changed', rows[task].lost);
  }
  const outcomes = jobs.map(job => {
    const { flags, lost } = rows[job.task];
    return { ...job, mark: flags[job.arm] === lost ? 'P' : 'F', usd: 0 };
  });
  const report = score(plan, { planHash, outcomes, date: '2026-12-27' });
  const bits = f => tasks.map(t => Number(f(rows[t]))).join('');
  report.pairs = pairs;
  report.lost = bits(row => row.lost);
  report.exact = bits(row => row.exact);
  for (const row of report.scores) row.asked = bits(r => r.flags[row.arm]);
  return report;
}

const fresh = process.argv.includes('--collect');
const result = fresh ? await collect() : JSON.parse(read('trials/changelogs/result.json'));
if (!fresh) {
  summarize(plan, result);
  if (process.argv.includes('--replay')) {
    const observed = await collect();
    for (const key of Object.keys(observed)) assert.deepEqual(result[key], observed[key]);
  }
}
assert.equal(new Set(Object.values(result.pairs).map(pair => pair.join(':'))).size, 8);
assert.equal(result.lost, tasks.map(t => Number(/-(stale|partial)$/.test(t))).join(''));
assert.match(result.exact, /^[01]{28}$/);
const good = {};
let fullHits = 0;
let ordinaryExtra = 0;
for (const { arm, marks, asked } of result.scores) {
  assert.match(asked, /^[01]{28}$/);
  assert.equal(marks, [...asked].map((x, i) => x === result.lost[i] ? 'P' : 'F').join(''));
  const extra = tasks.filter((_, i) => asked[i] === '1' && result.lost[i] === '0');
  const missed = tasks.filter((_, i) => asked[i] === '0' && result.lost[i] === '1');
  good[arm] = marks.split('P').length - 1;
  if (arm === 'hunks') {
    fullHits = tasks.filter((t, i) => t.endsWith('-stale') && asked[i] === '1').length;
    ordinaryExtra = extra.filter(t => !t.endsWith('-rollback')).length;
  }
  console.error(arm, good[arm], 'correct, extras', extra, 'missed', missed);
}
const { hunks, ...others } = good;
const decision = hunks <= good.stock ? 'retire' :
  hunks >= Math.max(...Object.values(others)) + 2 && fullHits >= 7 && ordinaryExtra === 0 ? 'advance' : 'hold';
console.error('Decision', decision);
if (fresh) console.log(JSON.stringify({ ...result, decision }, null, 2));
else assert.equal(decision, result.decision);

// Sensitivity analysis after scoring. Perfect knowledge of read completeness
// is available only to the experiment. Leave all registered decisions intact.
for (const { arm, asked } of result.scores) {
  const corrected = [...asked].map((b, i) => result.exact[i] === '1' ? b : '0');
  const invalid = tasks.filter((_, i) => asked[i] !== corrected[i]);
  console.error(arm, 'exact reads only', corrected.filter((b, i) => b === result.lost[i]).length,
    'correct, suppressed', invalid);
}
