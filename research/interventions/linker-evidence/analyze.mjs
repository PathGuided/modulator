import './check.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { scenarios, observe, grade, rawLocation } from './scenarios.mjs';
import { replay } from './replay.mjs';

const load = name => JSON.parse(readFileSync(new URL('./trials/loader/' + name + '.json', import.meta.url)));
const plan = load('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '2945bcc4b2ccd4e888d95afe26ba1e5391f530115ce85b10245b7b898470b852');
assert.equal(plan.tasks.length, scenarios.length);
const results = new Map();
const arms = Object.keys(plan.arms);
for (const [i, task] of plan.tasks.entries()) {
  await observe(scenarios[i], async (cwd, event, broken) => {
    const raw = rawLocation(event.text);
    assert.equal(raw.length, Number(event.isError), task);
    assert.equal(grade([], broken, raw).extras, 0, task);
    const row = { broken: broken.length, raw: grade([], broken, raw).mark };
    for (const arm of arms) {
      const notes = await replay(cwd, event, arm);
      if (process.argv.includes('--trace')) console.log(task, arm, broken, raw, notes);
      assert(notes.length <= 1);
      row[arm] = {
        ...grade(notes, broken), visible: grade(notes, broken, raw).mark,
        bytes: Buffer.byteLength(notes.join(''))
      };
    }
    results.set(task, row);
  });
}
const outcomes = jobs.map(job => ({ ...job, mark: results.get(job.task)[job.arm].mark, usd: 0 }));
const result = score(plan, { planHash, outcomes, date: '2026-12-27' });
const rows = [...results.values()];
const sum = f => rows.reduce((n, r) => n + Number(f(r)), 0);
const raw = rows.map(r => r.raw).join('');
const metrics = {};
for (const arm of arms) {
  metrics[arm] = {
    exact: sum(r => r[arm].mark === 'P'),
    gains: sum(r => r[arm].mark === 'P' && r.stock.mark !== 'P'),
    losses: sum(r => r[arm].mark !== 'P' && r.stock.mark === 'P'),
    extras: sum(r => r[arm].extras), misses: sum(r => r[arm].misses),
    bytes: sum(r => r[arm].bytes),
    visible: sum(r => r[arm].visible === 'P'),
    visibleMarks: rows.map(r => r[arm].visible).join('')
  };
}
const { witness, ...controls } = metrics;
const advance = witness.gains >= 4 && !witness.losses && !witness.extras &&
  Object.values(controls).every(c => witness.exact > c.exact) &&
  witness.visible > metrics.stock.visible && witness.visible > sum(r => r.raw === 'P');
const hold = witness.exact > metrics.stock.exact && witness.visible >= metrics.stock.visible;
const actual = {
  ...result, raw, clean: sum(r => !r.broken), broken: sum(r => r.broken), metrics,
  decision: advance ? 'advance' : hold ? 'hold' : 'retire'
};
if (process.argv.includes('--show')) console.log(JSON.stringify(actual, null, 2));
else {
  const { finding, next, ...expected } = load('result');
  assert.deepEqual(actual, expected);
  console.log(actual.decision, finding, next);
}
