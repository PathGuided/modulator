import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, grade, replay } from './replay.mjs';
import cases from './cases.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/green/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '1929b2bdaf501288c21455e7198fc29818a6b6665779ea7bbd15e3a4b7c01865');
assert.deepEqual(plan.tasks, cases.map(spec => spec.id));
assert.deepEqual(arms, Object.keys(plan.arms));
const results = new Map(), outcomes = [];
for (const job of jobs) {
  const spec = cases.find(c => c.id === job.task);
  if (!results.has(spec)) {
    const run = await replay(spec);
    results.set(spec, { ...run, needs: !run.exercised && run.runnable });
  }
  const { decisions, needs } = results.get(spec);
  outcomes.push({ ...job, mark: grade(decisions[arms.indexOf(job.arm)], spec.file, !needs), usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const rows = cases.map(spec => results.get(spec));
const bits = fn => rows.map(row => Number(fn(row))).join('');
result.exercised = bits(r => r.exercised);
result.runnable = bits(r => r.runnable);
result.failed = bits(r => r.failed);
result.stockBuilderCalls = rows.reduce((count, r) => count + r.turn, 0);
for (const score of result.scores) {
  const message = r => r.decisions[arms.indexOf(score.arm)];
  score.requested = bits(r => Boolean(message(r)));
  score.redundant = rows.filter(r => message(r) && !r.needs).length;
  score.missedFailures = rows.filter(r => !message(r) && r.failed).length;
  score.bytes = rows.reduce((n, r) => n + Buffer.byteLength(message(r) ?? ''), 0);
}
const byArm = arm => result.scores.find(score => score.arm === arm);
const passes = arm => [...byArm(arm).marks].filter(mark => mark === 'P').length;
const gain = passes('selector') - passes('stock');
const { missedFailures, redundant } = byArm('selector');
const best = Math.max(...['unquote', 'request', 'literal'].map(passes));
const decision = gain <= 0 || missedFailures >= 3 ? 'retire' :
  gain >= 4 && passes('selector') >= best + 2 && !missedFailures && redundant <= 1 ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ ...result, decision }, null, 2));
} else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, arms.map(passes));
}
