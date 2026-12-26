import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd, summarize } from '../../trials/registry.mjs';
import { fixture, menu, taskIds } from './screen.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/pilot/' + file, import.meta.url)));
const plan = read('plan.json');
const offered = new Set(taskIds.filter((task, i) => {
  const { rows, expected } = fixture(task);
  return menu(rows, i).some(ids => ids.length === expected.length && ids.every(id => expected.includes(id)));
}));
assert.deepEqual(taskIds.filter(id => !offered.has(id)), ['metrics', 'logs', 'themes', 'delivery']);

function describe(rows) {
  return {
    tasks: rows.length, passed: rows.filter(r => r.mark === 'P').length,
    picked: rows.filter(r => r.picked).length, valid: rows.filter(r => ['P', 'F'].includes(r.mark)).length,
    blocked: rows.filter(r => r.blocked).length, usd: sumUsd(rows),
  };
}

export function report(run) {
  const card = score(plan, run);
  for (const r of run.outcomes) {
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].model, r.model);
    assert.equal(r.calls[0].provider, r.model === 'meta/muse-ember-1.1' ? 'Meta' : 'Tencent');
    assert.equal(r.calls[0].usd, r.usd);
    if (['P', 'F'].includes(r.mark)) {
      assert.equal(typeof r.picked, 'boolean');
      assert.equal(typeof r.blocked, 'boolean');
      if (r.mark === 'P') assert.ok(!r.blocked);
      if (r.picked) assert.ok(r.arm === 'tool' && !r.blocked);
    }
  }
  const comparisons = plan.models.map(model => {
    const [control, tool] = plan.primary.map(arm => plan.tasks.map(task =>
      run.outcomes.find(r => r.model === model && r.arm === arm && r.task === task)));
    const cheaper = tool.filter((r, i) => r.mark === 'P' && control[i].mark === 'P' && r.usd < control[i].usd).length;
    const losses = tool.filter((r, i) => r.mark !== 'P' && control[i].mark === 'P').length;
    const [a, b] = [describe(control), describe(tool)];
    const savings = a.passed && b.passed ? 1 - (b.usd / b.passed) / (a.usd / a.passed) : null;
    return {
      model, losses, cheaper, savingsPct: savings === null ? null : Number((savings * 100).toFixed(1)),
      efficient: savings >= 0.25 && !losses && b.passed >= 11 && cheaper >= 9,
      groups: [control, tool].map(rows => ({
        arm: rows[0].arm, total: describe(rows),
        available: describe(rows.filter(r => offered.has(r.task))),
        missing: describe(rows.filter(r => !offered.has(r.task))),
      })),
    };
  });
  return { card, comparisons };
}

if (import.meta.main) {
  const data = report(read('charges.json'));
  const saved = read('result.json');
  summarize(plan, saved);
  assert.deepEqual(data.card.scores, saved.scores);
  assert.equal(data.card.date, saved.date);
  console.log(JSON.stringify(data.comparisons, null, 2));
}
