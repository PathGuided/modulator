import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { grade, prices, replay } from './replay.mjs';
import { histories } from './archive.mjs';

const [, , id = 'cost', path] = process.argv;
const read = file => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
const policies = Object.keys(plan.arms);
assert.equal(planHash, id === 'search' ? '8730ffd0e45fb1a3212d8d5bc1424b2806dee56ede6abc598285fc83e44392f1' : '540efd00e1ca280a325c59c08d26f92f0909439c11df36b073093d805f40fa77');
const variations = { base: {}, scaled: { factor: 0.9 }, long: { note: 1500 } };
const sum = rows => rows.reduce((a, row) => a + row.cost, 0);
const mark = (rows, i) => grade(rows[i], Math.min(...rows.map(r => r.cost)));

function measure(tasks, model, settings) {
  const price = prices[model.slice('prices-'.length)];
  return plan.tasks.map(task => {
    const raw = policies.map(arm => replay(tasks[task], arm, price, settings));
    return raw.map(({ lost, ...row }) => ({
      ...row, missing: lost.length, additional: lost.filter(k => !raw[0].lost.includes(k)).length,
    }));
  });
}

const sumLost = rows => rows.reduce((a, r) => a + r.missing, 0);

function compare(rows) {
  const columns = policies.map((_, i) => rows.map(group => group[i]));
  const [stock, fixed] = columns.map(sum);
  const candidate = sum(columns.at(-1));
  const added = columns.at(-1).reduce((s, r) => s + r.additional, 0);
  const worst = Math.max(...columns.at(-1).map((r, i) => r.cost / columns[0][i].cost));
  const viable = !added && columns.at(-1).every(r => r.taskKept);
  if (id === 'search') {
    const whole = sum(columns[2]);
    const improves = candidate < whole || sumLost(columns.at(-1)) < sumLost(columns[2]);
    return { stock, fixed, whole, candidate, added, worst, improves,
      qualifies: viable && candidate <= 0.9 * stock && worst <= 1.05 };
  }
  return { stock, fixed, candidate, added, worst,
    qualifies: viable && candidate <= 0.85 * stock && candidate <= 0.95 * fixed && worst <= 1.05 };
}

function decision(detail) {
  const base = compare(detail.base);
  if (base.added || base.candidate >= base.stock) return 'retire';
  if (id === 'search' && !base.improves) return 'hold';
  return Object.values(detail).every(rows => compare(rows).qualifies) ? 'advance' : 'hold';
}
function run(tasks) {
  const panels = {};
  for (const model of plan.models) {
    panels[model] = Object.fromEntries(Object.entries(variations).map(([key, settings]) =>
      [key, measure(tasks, model, settings)]));
  }
  const outcomes = jobs.map(job => ({ ...job, usd: 0, mark: mark(
    panels[job.model].base[plan.tasks.indexOf(job.task)], policies.indexOf(job.arm)) }));
  const result = score(plan, { planHash, date: '2026-12-27', outcomes });
  return { ...result, panels };
}

const result = path ? run(await histories(path)) : read('result');
if (path) console.log(JSON.stringify(result));
else summarize(plan, result);
for (const model of plan.models) {
  const detail = result.panels[model];
  for (const [key, rows] of Object.entries(detail)) {
    assert.equal(rows.length, plan.tasks.length);
    for (const [i, group] of rows.entries()) for (const row of group) {
      assert.equal(row.anchors, [128, 0, 0, 24][i]);
      assert.equal(row.calls, [47, 0, 0, 12][i]);
      assert(row.taskKept && row.missing >= row.lostCalls && row.lostCalls <= row.calls);
      assert(row.missing >= row.lostStrict && row.missing <= row.anchors && row.lostStrict <= row.strict);
      assert(row.additional <= row.missing && row.overhead >= 0 && row.cost > row.overhead);
    }
    const c = compare(rows);
    console.log(model, key, c.stock.toFixed(5), c.fixed.toFixed(5), c.candidate.toFixed(5),
      c.added, c.worst.toFixed(3), decision(detail));
  }
  for (const [i, arm] of policies.entries()) {
    const row = result.scores.find(s => s.model === model && s.arm === arm);
    assert.equal(row.marks, detail.base.map(group => mark(group, i)).join(''));
    console.log(arm, row.marks, detail.base.map(group => {
      const r = group[i];
      return [r.resets.length, r.anchors, r.missing, r.calls, r.lostCalls, r.strict, r.lostStrict].join('/');
    }).join(' '));
  }
  if (!path) assert.equal(result.byModel[model].decision, decision(detail));
}
