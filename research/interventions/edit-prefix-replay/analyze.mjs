import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { exercise } from './check.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/python-transitions/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '72ec653b4b8895c4c280b26f3a55bc629dcbabe2808884e8f7aabff658fc1b51');
const order = {};
for (const { task, arm } of jobs) (order[task] ??= []).push(arm);
const data = Object.fromEntries(exercise('score', order).split('\n').map(line => JSON.parse(line)));
const outcomes = jobs.map(job => ({ ...job, mark: data[job.task][job.arm].mark, usd: 0 }));
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const detail = {};
const passes = {};
for (const { arm, marks } of report.scores) {
  const rows = plan.tasks.map(task => data[task][arm]);
  passes[arm] = marks.split('P').length - 1;
  detail[arm] = {
    wrong: plan.tasks.filter((_, i) => rows[i].wrong),
    extraChecks: rows.map(r => r.calls),
    collectionFailures: rows.reduce((n, r) => n + r.invalid, 0),
  };
}
const losses = plan.tasks.some(t => data[t].files.mark === 'P' && data[t].prefix.mark === 'F');
const eligible = !losses && passes.prefix >= passes.files + 2 && passes.prefix > Math.max(passes.latest, passes.skip)
  && Math.max(...detail.prefix.extraChecks) <= 3;
const decision = detail.prefix.wrong.length ? 'retire' : eligible ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ ...report, detail }, null, 2));
} else {
  const result = read('result');
  summarize(plan, result);
  const { byModel, finding, next, ...saved } = result;
  assert.deepEqual(saved, { ...report, detail });
  assert.equal(byModel['offline/deterministic'].decision, decision);
  console.log({ passes, decision });
}
