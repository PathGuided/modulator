import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './fixtures.mjs';
import { run } from './run-check.mjs';
import { choices, correct } from './grade.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/locations/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '78e67a2820c646eeff0a20350329f779647af16efe858b35563c6af17bae3b37');
assert.deepEqual(plan.tasks, cases.map(t => t.name));

function replay() {
  assert.equal(process.versions.node, '24.9.0');
  for (const task of cases) {
    if (!task.expected && task.name !== 'slow') continue;
    const fixed = run({ files: task.repaired, head: task.head }, false, 3000);
    assert(!fixed.timeout && fixed.text === (task.output ?? ''), task.name);
  }
  return cases.map((task, i) => {
    const first = run(task, i % 2 === 1);
    const next = run(task, i % 2 === 0);
    const [plain, sampled] = i % 2 ? [next, first] : [first, next];
    return { plain, sampled };
  });
}

const calculating = process.argv[2] === '--replay';
const saved = calculating ? null : read('result');
const records = saved?.records ?? replay();
assert.equal(records.length, cases.length);
const picks = records.map(({ plain, sampled }) => choices(plain, sampled));
const outcomes = jobs.map(job => {
  const i = plan.tasks.indexOf(job.task);
  const raw = ['stock', 'static'].includes(job.arm);
  const result = raw ? records[i].plain : records[i].sampled;
  return { ...job, mark: correct(cases[i], result, picks[i][job.arm]) ? 'P' : 'F', usd: 0 };
});
const result = { ...score(plan, { outcomes, planHash, date: '2026-12-27' }), records };
if (calculating) console.log(JSON.stringify(result));
else {
  summarize(plan, saved);
  assert.deepEqual(saved.scores, result.scores);
}
const pass = arm => [...result.scores.find(s => s.arm === arm).marks].map(m => m === 'P');
const count = arm => pass(arm).filter(Boolean).length;
for (const { arm, marks } of result.scores) console.log(arm, marks, count(arm));
for (const [i, t] of cases.entries()) {
  const { plain: a, sampled: b } = records[i];
  console.log(t.name, a.ms, b.ms, a.timeout, b.timeout, b.captured, picks[i].static, picks[i].stack);
}
const same = records.every(({ plain: a, sampled: b }) => a.timeout === b.timeout && a.text === b.text);
const ok = pass('stack');
const clean = cases.every((t, i) => ok[i] || (t.expected ? !pass('static')[i] : t.name === 'slow'));
const gains = count('stack') - Math.max(count('stock'), count('static'));
const decision = count('stack') <= count('static') || cases.some((t, i) => !t.timeout && !ok[i])
  ? 'retire' : same && clean && gains >= 3 && count('stack') > count('leaf') ? 'advance' : 'hold';
console.log(decision);
if (!calculating) assert.equal(saved.decision, decision);
