import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { arms } from './inventory.mjs';
import { grade, probe } from './probe.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/ignored/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'd2ba00b8ec0754e0e547e2b429620084ee61f17c2cfcaf190b36e889d573cf79');
assert.deepEqual(plan.tasks, cases.map(c => c.id));
assert.deepEqual(arms, Object.keys(plan.arms));
const data = new Map(), outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  if (!data.has(task)) data.set(task, probe(cases.find(c => c.id === task)));
  const r = data.get(task);
  outcomes.push({ ...job, mark: grade(r.requests[arm], r), usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const rows = plan.tasks.map(id => data.get(id));
const bits = fn => rows.map(r => Number(fn(r))).join('');
result.changedMembers = bits(r => r.changed);
result.compilerFailed = bits(r => r.broken);
result.inventoryCounts = rows.map(r => r.counts);
for (const entry of result.scores) {
  const ask = r => r.requests[entry.arm];
  entry.requests = bits(ask);
  entry.redundant = rows.filter(r => ask(r) && !r.changed && !r.broken).length;
  entry.missed = rows.filter(r => !ask(r) && (r.broken || r.changed)).length;
  entry.missedCompilerFailures = rows.filter(r => !ask(r) && r.broken).length;
}
const passes = arm => result.scores.find(r => r.arm === arm).marks.split('P').length - 1;
const gain = passes('text') - passes('stock');
const text = result.scores.find(r => r.arm === 'text');
const lost = rows.some(r => r.broken && r.requests.metadata && !r.requests.text);
const decision = lost || gain <= 0 ? 'retire' : gain >= 4 && passes('text') >= passes('metadata') + 2 &&
  !text.missedCompilerFailures && text.redundant <= 1 ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...result, decision }, null, 2));
else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, arms.map(passes));
}
