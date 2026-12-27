import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { tasks, history, correct } from './tasks.mjs';
import { guard } from './guard.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/writes/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '293f828cced5e7307f3fbf026a1d54bbee53efed108f9d42aefaabf6ef603988');
const sample = [...tasks, ...history()];
assert.deepEqual(plan.tasks, sample.map(t => t.name));
const replay = process.argv.includes('--replay');
const saved = replay ? null : read('result');
const records = {};
if (replay) {
  const { apply } = await import('./host.mjs');
  const { loadHostPi } = await import('../../../src/adapters/pi/host-pi.mjs');
  assert.equal((await loadHostPi()).piAgent.VERSION, '1.10.0');
  for (const job of jobs) {
    const t = sample.find(t => t.name === job.task);
    const result = await apply(t, guard(job.arm));
    const arm = records[job.arm] ??= {};
    arm[t.name] = { refused: result.blocked, exact: result.preserved &&
      result.body === (result.blocked ? t.current : t.proposal) };
    assert.equal(correct(t, result), arm[t.name].exact && result.blocked === t.unsafe);
    console.error(JSON.stringify({ task: t.name, arm: job.arm, ...arm[t.name] }));
  }
}
const bits = k => Object.fromEntries(Object.keys(plan.arms).map(arm =>
  [arm, plan.tasks.map(name => Number(records[arm][name][k])).join('')]));
const refused = saved?.refused ?? bits('refused');
const exact = saved?.exact ?? bits('exact');
const outcomes = jobs.map(job => {
  const i = plan.tasks.indexOf(job.task);
  for (const values of [refused, exact]) assert.match(values[job.arm], /^[01]{26}$/);
  const ok = exact[job.arm][i] === '1' && (refused[job.arm][i] === '1') === sample[i].unsafe;
  return { ...job, mark: ok ? 'P' : 'F', usd: 0 };
});
const result = { ...score(plan, { outcomes, planHash, date: '2026-12-27' }), refused, exact };
if (replay) console.log(JSON.stringify(result));
else {
  summarize(plan, saved);
  assert.deepEqual(saved.scores, result.scores);
}
const pass = arm => [...result.scores.find(s => s.arm === arm).marks].map(m => m === 'P');
const count = arm => pass(arm).filter(Boolean).length;
const hits = arm => pass(arm).filter((p, i) => sample[i].unsafe && p).length;
const losses = arm => pass(arm).filter((p, i) => !sample[i].unsafe && !p).length;
for (const { arm, marks } of result.scores) {
  console.log(arm, marks, count(arm), 'protected', hits(arm), 'lost', losses(arm));
}
const ok = pass('nested');
console.log('misses', sample.filter((_, i) => !ok[i]).map(t => t.name));
const total = count('nested');
const decision = losses('nested') >= 3 || total <= count('stock') ? 'retire' :
  hits('nested') >= 9 && total >= Math.max(count('changed'), count('lines')) + 3 && total > count('flat') &&
  sample.every((t, i) => !t.name.endsWith('-merged') || ok[i]) ? 'advance' : 'hold';
console.log(decision);
if (!replay) assert.equal(saved.decision, decision);
