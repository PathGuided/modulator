import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { prices, replay } from '../context-inventory/replay.mjs';
import { histories } from '../context-inventory/archive.mjs';
import { policies } from './policy.mjs';

import { workload } from './stress.mjs';
const stress = process.argv[2] === 'stress';
const study = stress ? 'stress' : 'timing';
const read = name => JSON.parse(readFileSync(new URL('./trials/' + study + '/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, stress ? 'cded2c8cad4077600425728ab4978cb08ddc3f8787d91dc36ee3453c179a15bf' : 'bd5c5cfcaef0f796961873ad6b30e0116e6b88cd9bbbcefc6f687bb24a191567');
const variants = stress ? { base: {} } : { base: {}, scaled: { factor: 0.9 }, long: { note: 1500 } };
const keys = Object.keys(policies);
assert.deepEqual(keys, Object.keys(plan.arms));
const safe = row => row.taskKept && !row.additional;
function mark(rows, arm) {
  const item = rows[keys.indexOf(arm)];
  return safe(item) && item.cost <= Math.min(...rows.filter(safe).map(row => row.cost)) * 1.02 ? 'P' : 'F';
}
function measure(tasks, model, variant) {
  return plan.tasks.map(task => {
    const rows = Object.values(policies).map(policy =>
      replay(tasks[task], policy.arm, prices[model.slice('prices-'.length)], { ...variant, ...policy }));
    return rows.map(({ cost, lost, taskKept, trims = [], resets }) => ({
      cost, missing: lost.length, additional: lost.filter(k => !rows[0].lost.includes(k)).length,
      taskKept, trims, resets,
    }));
  });
}
function calculate(tasks) {
  const panels = {};
  for (const model of plan.models) {
    panels[model] = Object.fromEntries(Object.entries(variants).map(([key, variant]) =>
      [key, measure(tasks, model, variant)]));
  }
  const outcomes = jobs.map(job => ({ ...job, usd: 0, mark: mark(
    panels[job.model].base[plan.tasks.indexOf(job.task)], job.arm) }));
  return { ...score(plan, { outcomes, planHash, date: '2026-12-27' }), panels };
}
function inspect(groups) {
  const totals = keys.map((_, i) => groups.reduce((sum, rows) => sum + rows[i].cost, 0));
  const [stock, , clock, payback, both] = totals;
  const worst = Math.max(...groups.map(rows => rows.at(-1).cost / rows[0].cost));
  const ok = groups.every(rows => safe(rows.at(-1)));
  return { totals, worst, retire: !ok || both >= stock,
    qualify: ok && both <= stock * 0.95 && both < Math.min(clock, payback) && worst <= 1.05 };
}

const path = process.argv[stress ? 3 : 2];
const result = !path ? read('result') : calculate(stress
  ? Object.fromEntries(plan.tasks.map(name => [name, workload(name)])) : await histories(path));
if (path) console.log(JSON.stringify(result));
else summarize(plan, result);
const previous = JSON.parse(readFileSync(new URL('../context-inventory/trials/search/result.json', import.meta.url)));
for (const model of plan.models) {
  const panels = result.panels[model];
  for (const [name, groups] of Object.entries(panels)) {
    if (!stress) for (const [t, rows] of groups.entries()) {
      for (const [index, prior] of [[0, 0], [1, 3]]) {
        const old = previous.panels[model][name][t][prior];
        for (const key of ['cost', 'missing', 'additional', 'resets', 'trims'])
          assert.deepEqual(rows[index][key], old[key] ?? []);
      }
    }
    const { totals, worst } = inspect(groups);
    console.log(model, name, totals.map(n => n.toFixed(5)).join(' '), worst.toFixed(3));
  }
  let decision = inspect(panels.base).retire ? 'retire' :
    Object.values(panels).every(g => inspect(g).qualify) ? 'advance' : 'hold';
  for (const arm of keys) {
    const row = result.scores.find(r => r.model === model && r.arm === arm);
    assert.equal(row.marks, panels.base.map(rows => mark(rows, arm)).join(''));
  }
  if (stress) {
    const { totals } = inspect(panels.base);
    const loss = panels.base.filter(rows => !safe(rows[2])).length;
    const worst = Math.max(...panels.base.map(rows => rows[2].cost / rows[0].cost));
    decision = loss || totals[2] > totals[0] ? 'retire'
      : totals[2] <= 0.95 * totals[0] && worst <= 1.05 ? 'advance' : 'hold';
    console.log('missing opportunities', loss, 'highest cost ratio', worst);
  }
  console.log(decision);
  if (!path) assert.equal(result.byModel[model].decision, decision);
}
