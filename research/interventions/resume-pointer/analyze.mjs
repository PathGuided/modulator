import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './page.mjs';
import { replay } from './replay.mjs';
import cases from './cases.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/pages/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '922cded3050c78245c2b5ae495c1e9933e1568cf1f2d3ae2fe5ac36670a70975');
assert.deepEqual(plan.tasks, cases.map(spec => spec.id));
assert.deepEqual(arms, Object.keys(plan.arms));
const runs = new Map(), outcomes = [];
for (const job of jobs) {
  const spec = cases.find(c => c.id === job.task);
  if (!runs.has(spec)) {
    try { runs.set(spec, await replay(spec)); }
    catch (err) { console.error(job.task); throw err; }
  }
  const { mark } = runs.get(spec).decisions[arms.indexOf(job.arm)];
  outcomes.push({ ...job, mark, usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const rows = cases.map(spec => runs.get(spec));
result.available = rows.map(r => Number(r.target)).join('');
result.sideBytes = rows.map(r => r.bytes);
for (const record of result.scores) {
  const pick = row => row.decisions[arms.indexOf(record.arm)];
  record.attempts = rows.map(r => Number(pick(r).attempted)).join('');
  record.resumedPages = rows.filter((r, i) => !cases[i].same && r.target && pick(r).mark === 'P').length;
  record.missed = rows.filter(r => r.target && pick(r).mark === 'F').length;
  record.stale = rows.filter(r => !r.target && pick(r).attempted).length;
}
const byArm = arm => result.scores.find(r => r.arm === arm);
const passes = arm => [...byArm(arm).marks].filter(mark => mark === 'P').length;
const page = byArm('page');
const gain = passes('page') - passes('whole');
const decision = page.stale || gain <= 0 ? 'retire' : gain >= 2 && passes('page') >= passes('heading') + 2 &&
  page.resumedPages >= 4 && Math.max(...result.sideBytes) < 1400 ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.error('Host validation read ms', rows.map(r => Math.round(r.ms * 10) / 10));
  console.log(JSON.stringify({ ...result, decision }));
} else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, arms.map(passes));
}
