import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { arms } from './policy.mjs';
import { compilers, grade, probe } from './probe.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/default/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'cbb10f844601a3dfce32a040b15ad51da5867a92048508b763fa8adfa1c0132b');
assert.deepEqual(plan.tasks, cases.map(c => c.id));
assert.deepEqual(arms, Object.keys(plan.arms));
assert.deepEqual(plan.models, Object.keys(compilers));
const data = new Map(), outcomes = [];
for (const job of jobs) {
  const { task, arm, model } = job;
  const key = model + '/' + task;
  if (!data.has(key)) data.set(key, probe(cases.find(c => c.id === task), compilers[model]));
  const r = data.get(key);
  outcomes.push({ ...job, mark: grade(r.requests[arm], r.broken), usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
result.byModel = {};
for (const model of plan.models) {
  const rows = plan.tasks.map(task => data.get(model + '/' + task));
  const bits = fn => rows.map(r => Number(fn(r))).join('');
  const entries = result.scores.filter(e => e.model === model);
  for (const e of entries) {
    e.requested = bits(r => r.requests[e.arm]);
    e.unnecessary = rows.filter(r => r.requests[e.arm] && !r.broken).length;
    e.missed = rows.filter(r => !r.requests[e.arm] && r.broken).length;
    e.eligibleMiss = rows.filter(r => r.before && !r.requests[e.arm] && r.broken).length;
  }
  const passes = arm => entries.find(r => r.arm === arm).marks.split('P').length - 1;
  const gain = passes('combined') - passes('stock');
  const both = entries.find(r => r.arm === 'combined');
  const decision = gain <= 0 ? 'retire' : gain >= 6 && passes('combined') >= passes('listed') + 2 &&
    !both.eligibleMiss && both.unnecessary <= 2 ? 'advance' : 'hold';
  result.byModel[model] = {
    before: bits(r => r.before), after: bits(r => r.after), broken: bits(r => r.broken), decision,
    finding: 'Combined ' + passes('combined') + '/' + rows.length + ' against ' + passes('stock') +
      ' for stock, with ' + both.eligibleMiss + ' missed failures on eligible records.',
    next: 'Verify directory additions and unnecessary requests before any behavior study.',
  };
}
if (process.argv.includes('--report')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.deepEqual(result, expected);
  for (const row of Object.values(result.byModel)) console.log(row.decision, row.finding);
}
