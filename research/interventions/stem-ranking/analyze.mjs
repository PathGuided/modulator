import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { layouts, queries, replay } from './fixtures.mjs';
import { grade } from './grade.mjs';
import { message } from './ranking.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/variants/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'cace9d18ce751d044507b6086ca746295777faf10228676b56f204c374cb5a76');
const tasks = queries();
assert.deepEqual(plan.tasks, Object.keys(tasks));
assert.ok(plan.source.includes(createHash('sha256').update(JSON.stringify(tasks)).digest('hex')));

// Capture the same eligible read event for all arms before applying assignments.
const events = new Map();
for (const [index, layout] of layouts.entries()) {
  const items = Object.values(tasks).filter(t => t.index === index);
  if (items.length) replay(layout, items, (item, event) => events.set(item, event));
}
const rows = Object.fromEntries(plan.tasks.map(id => [id, {}]));
const outcomes = jobs.map(job => {
  const { task, arm } = job;
  const item = tasks[task];
  const event = events.get(item);
  const text = message(event, item.request, arm);
  const result = grade(text, item.intended, event.observations.directory_listings[0].entries);
  rows[task][arm] = result;
  return { ...job, mark: result.mark, usd: 0 };
});

function totals(ids) {
  const count = fn => ids.filter(id => fn(rows[id])).length;
  const arms = Object.keys(plan.arms).map(arm => [arm, {
    first: count(r => r[arm].rank === 1), visible: count(r => r[arm].rank > 0),
    bytes: ids.reduce((n, id) => n + rows[id][arm].bytes, 0),
  }]);
  const paired = {
    gains: count(r => r.distance.rank !== 1 && r.hybrid.rank === 1),
    losses: count(r => r.distance.rank === 1 && r.hybrid.rank !== 1),
    dropped: count(r => r.distance.rank && !r.hybrid.rank),
    recovered: count(r => !r.distance.rank && r.hybrid.rank),
  };
  return { n: ids.length, ...Object.fromEntries(arms), ...paired };
}

function groups(key) {
  const ids = Object.groupBy(plan.tasks, id => key(tasks[id]));
  return Object.fromEntries(Object.entries(ids).map(([name, items]) => [name, totals(items)]));
}
const all = totals(plan.tasks);
const byKind = groups(t => t.kind);
const byProject = groups(t => layouts[t.index].project);
const bySize = groups(t => layouts[t.index].names.length <= 20 ? 'small' : 'large');
const more = Object.values(byProject).filter(p => p.gains > p.losses).length;
const retire = all.hybrid.first <= Math.max(all.distance.first, all.exact.first) || all.dropped > 0;
const advance = all.gains - all.losses >= 2 && all.losses <= 5 && more >= 2 && all.hybrid.first > all.window.first;
const decision = retire ? 'retire' : advance ? 'advance' : 'hold';
const report = { ...score(plan, { planHash, date: '2026-12-27', outcomes }), all, byKind, byProject, bySize };
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan, stored);
  const { byModel, finding, next, ...saved } = stored;
  assert.deepEqual(saved, report);
  assert.equal(byModel[plan.models[0]].decision, decision);
}
console.error(all, decision, more, 'projects with more first places');
for (const [key, stats] of Object.entries({ ...byKind, ...byProject, ...bySize })) {
  console.error(key, stats.n, ...Object.keys(plan.arms).map(arm => stats[arm].first + '/' + stats[arm].visible),
    stats.gains, stats.losses, stats.recovered, stats.dropped);
}
for (const [id, r] of Object.entries(rows)) {
  if ((r.distance.rank === 1 && r.hybrid.rank !== 1) || (r.distance.rank && !r.hybrid.rank)) {
    console.error(id, tasks[id].request, tasks[id].intended, r.distance.rank, r.hybrid.rank);
  }
}

// Recount the head-to-head reversals from the framework's ordered marks.
const marks = Object.fromEntries(report.scores.map(row => [row.arm, row.marks]));
for (const control of ['distance', 'exact']) {
  const flips = (from, to) => plan.tasks.filter((_, i) => marks[control][i] === from && marks.hybrid[i] === to);
  console.error('Hybrid vs', control, 'gains', flips('F', 'P').length, 'losses', flips('P', 'F').length);
}
