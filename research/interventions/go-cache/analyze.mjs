import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, correct } from './policy.mjs';
import { replay } from './replay.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const plan = JSON.parse(read('trials/contradiction/plan.json'));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'ffbe67b71fdd762aae34f9e97690c3da31ebc8153fc6610e7e61732e08483c9e');
assert(plan.source.endsWith(createHash('sha256').update(read('replay.mjs')).update(read('policy.mjs')).digest('hex')));
assert.deepEqual(Object.keys(plan.arms), arms);
assert.deepEqual(Object.keys(plan.scripts), plan.tasks);

async function collect() {
  const rows = {};
  for (const task of new Set(jobs.map(j => j.task))) {
    const row = await replay(plan.scripts[task]);
    assert(row.accepted, task);
    rows[task] = row;
    console.error(task, row.failure ? 'audit failed' : 'audit passed');
  }
  const outcomes = jobs.map(job => {
    const { flags, failure } = rows[job.task];
    return { ...job, mark: correct(+flags[job.arm], failure) ? 'P' : 'F', usd: 0 };
  });
  const report = score(plan, { planHash, outcomes, date: '2026-12-27' });
  for (const key of ['failure', 'cachedMs', 'auditMs', 'checks']) report[key] = plan.tasks.map(t => rows[t][key]);
  for (const row of report.scores) row.asked = plan.tasks.map(t => Number(rows[t].flags[row.arm])).join('');
  return report;
}

const fresh = process.argv.includes('--replay');
const result = fresh ? await collect() : JSON.parse(read('trials/contradiction/result.json'));
if (fresh) {
  console.log(JSON.stringify(result));
  const saved = JSON.parse(read('trials/contradiction/result.json'));
  for (const key of ['scores', 'failure', 'checks']) assert.deepEqual(result[key], saved[key]);
} else summarize(plan, result);
for (const key of ['failure', 'cachedMs', 'auditMs', 'checks']) {
  assert.equal(result[key].length, plan.tasks.length);
  assert(result[key].every(v => key === 'failure' ? typeof v === 'boolean' : Number.isSafeInteger(v) && v > 0));
}
const sum = xs => xs.reduce((a, b) => a + b, 0);
const counts = {};
for (const { arm, marks, asked } of result.scores) {
  assert.match(asked, /^[01]{14}$/);
  assert.equal([...asked].map((c, i) => correct(+c, result.failure[i]) ? 'P' : 'F').join(''), marks);
  const extra = plan.tasks.filter((_, i) => +asked[i] && !result.failure[i]);
  const missed = plan.tasks.filter((_, i) => !+asked[i] && result.failure[i]);
  counts[arm] = marks.split('P').length - 1;
  const extraMs = sum(result.auditMs.filter((_, i) => +asked[i] && !result.failure[i]));
  console.log(arm, counts[arm], 'correct, extra', extra, extraMs, 'ms, missed', missed);
}
const { stock, matched, recent, blanket } = counts;
const asks = result.scores.find(r => r.arm === 'matched').asked;
const unnecessary = result.failure.some((failed, i) => !failed && +asks[i]);
const decision = matched <= stock ? 'retire' :
  matched >= stock + 2 && matched > Math.max(recent, blanket) && !unnecessary ? 'advance' : 'hold';
console.log(decision, sum(result.checks), 'observed commands');
if (!fresh) assert.equal(result.decision, decision);
