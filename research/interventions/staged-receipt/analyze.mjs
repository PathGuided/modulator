import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './signal.mjs';
import { cases } from './cases.mjs';
import plan from './trials/refresh/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '3b024ff614228005dd96a9b1e91fdf9e89a0af56144b5ae7d0058e58421849cc');
const read = file => readFileSync(new URL(file, import.meta.url));
for (const [file, hash] of Object.entries(plan.sha256)) assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
assert.deepEqual(Object.keys(cases), plan.tasks);
assert.deepEqual(arms, Object.keys(plan.arms));
const run = process.argv.includes('--run');
const saved = run ? null : JSON.parse(read('trials/refresh/result.json'));
const session = run ? (await import('./sessions.mjs')).session : null;
const traces = {}, outcomes = [];
const totals = Object.fromEntries(arms.map(arm => [arm, { correct: 0, stale: 0, refused: 0 }]));
const cost = { status: 0, rereads: 0, bytes: 0, ms: 0 };
const losses = [];
for (const [task, script] of Object.entries(cases)) {
  const row = traces[task] = run ? await session(script) : saved.traces[task];
  assert.equal(row.sufficient, script[0]);
  assert.equal(row.reviews, Number(row.stock));
  assert.equal(row.status, 1 + row.stageViews + row.workViews);
  for (const key of Object.keys(cost)) {
    assert(Number.isSafeInteger(row[key]) && row[key] >= 0);
    cost[key] += row[key];
  }
  for (const arm of arms) {
    assert.equal(typeof row[arm], 'boolean');
    assert(!row[arm] || row.stock);
    const correct = row[arm] === row.sufficient;
    totals[arm].correct += Number(correct);
    totals[arm].stale += Number(!correct && row[arm]);
    totals[arm].refused += Number(!correct && !row[arm]);
    outcomes.push({ model: plan.models[0], task, repeat: 1, arm, usd: 0, mark: correct ? 'P' : 'F' });
  }
  if (row.stock && row.sufficient && !row.local) losses.push(task);
  console.error(task, arms.map(a => Number(row[a])).join(''), Number(row.sufficient), row.status);
}
assert.equal(outcomes.length, jobs.length);
const { stock, local } = totals;
const protectedCases = ['same', 'staged', 'restaged', 'approved', 'undo', 'note', 'noted'];
const better = arms.every(a => a === 'local' || totals[a].correct < local.correct);
const decision = local.correct <= stock.correct || losses.some(id => protectedCases.includes(id)) ? 'retire' :
  local.correct - stock.correct >= 3 && !local.stale && !losses.length && better ? 'advance' : 'hold';
const report = score(plan, { planHash, outcomes, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
console.error({ decision, totals, losses, cost });
if (saved) {
  assert.deepEqual(report.scores, saved.scores);
  assert.deepEqual(totals, saved.totals);
  assert.deepEqual(cost, saved.cost);
  assert.equal(decision, saved.decision);
  summarize(plan, saved);
} else console.log(JSON.stringify({ ...report, decision, totals, cost, traces }, null, 2));
