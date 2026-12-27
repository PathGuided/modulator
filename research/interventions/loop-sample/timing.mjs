import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { panel as timing, repeatTasks } from './stress.mjs';
import { run } from './run-check.mjs';
import { correct } from './grade.mjs';

const repeat = process.argv.includes('--repeat');
const panel = repeat ? repeatTasks : timing;
const id = repeat ? 'repeat' : 'timing';
const read = file => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, repeat ? '400f7ae3589477111013641ad897078ed8f6c71ccc0c5ca5a54def91c48c1a94' : '38a996a552282a82de443466c4fae5764e129ea26e06e275348ebc501ca1f70f');
assert.deepEqual(plan.tasks, panel.map(t => t.name));
const arms = Object.keys(plan.arms);

function replay() {
  assert.equal(process.versions.node, '24.9.0');
  return panel.map((task, i) => {
    const order = arms.slice(i % arms.length).concat(arms.slice(0, i % arms.length));
    return Object.fromEntries(order.map(arm => {
      const record = run(task, arm === 'stock' || arm === 'repeat' ? false : arm);
      console.error(JSON.stringify({ task: task.name, arm, record }));
      return [arm, record];
    }));
  });
}

const calculating = process.argv.includes('--replay');
const saved = calculating ? null : read('result');
const records = saved?.records ?? replay();
assert.equal(records.length, panel.length);
const outcomes = jobs.map(job => {
  const i = plan.tasks.indexOf(job.task);
  const record = records[i][job.arm];
  const hit = correct(panel[i], record, record.tail.map(f => f.file));
  return { ...job, mark: hit ? 'P' : 'F', usd: 0 };
});
const result = { ...score(plan, { outcomes, planHash, date: '2026-12-27' }), records };
if (calculating) console.log(JSON.stringify(result));
else {
  summarize(plan, saved);
  assert.deepEqual(saved.scores, result.scores);
}

const pass = arm => [...result.scores.find(s => s.arm === arm).marks].map(m => m === 'P');
for (const { arm, marks } of result.scores) console.log(arm, marks);
for (const [i, task] of panel.entries()) {
  console.log(task.name, ...arms.map(arm => records[i][arm].ms + (records[i][arm].timeout ? '*' : '')));
}
function replication() {
  const base = pass('stock'), control = pass('repeat'), sample = pass('async');
  const count = condition => panel.filter((task, i) => condition(i, task)).length;
  const busy = count((i, t) => t.name.startsWith('hang0-') && sample[i]);
  const delayed = count((i, t) => t.name.startsWith('hang125-') && sample[i]);
  const adverse = count((i, t) => !t.timeout && base[i] && control[i] && !sample[i]);
  const jitter = count((i, t) => !t.timeout && base[i] !== control[i]);
  const all = count((i, t) => !t.timeout && base[i] && control[i] && sample[i]);
  const losses = count((i, t) => !t.timeout && base[i] && !sample[i]);
  const gains = count((i, t) => !t.timeout && !base[i] && sample[i]);
  console.log({ busy, delayed, adverse, jitter, all, losses, gains });
  return adverse || !delayed ? 'retire' : all === 12 && delayed === 3 ? 'advance' : 'hold';
}

function screen() {
  const baseline = pass('stock').slice(4);
  const decisions = arms.slice(1).map(arm => {
    const ok = pass(arm);
    const losses = baseline.filter((p, j) => p && !ok[j + 4]).length;
    const hits = ok.slice(0, 4).filter(Boolean).length;
    const verdict = losses || !hits ? 'retire' : baseline.every(Boolean) && hits >= 3 ? 'advance' : 'hold';
    console.log(arm, hits, 'hits', losses, 'losses', verdict);
    return verdict;
  });
  return decisions.includes('advance') ? 'advance' : decisions.includes('hold') ? 'hold' : 'retire';
}
const decision = repeat ? replication() : screen();
console.log(decision);
if (!calculating) assert.equal(saved.decision, decision);
