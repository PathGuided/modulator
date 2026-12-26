// Offline report for this series of 8 + 12 task decision studies.
// The registry evaluates accuracy separately. Do not pool models or phases.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { studies, sumUsd } from './registry.mjs';

const ideas = ['batch-edits', 'failure-groups', 'build-closure', 'product-catalog', 'unit-normalization'];

function evaluate({ key, plan, models, result }) {
  const pilot = plan.id === 'pilot';
  const size = pilot ? 8 : 12;
  assert.equal(plan.tasks.length, size);
  assert.equal(plan.repeats, 1);
  assert.deepEqual(plan.primary, ['control', 'tool']);
  const [idea, phase] = key.split('/');
  const url = new URL('../interventions/' + idea + '/trials/' + phase + '/charges.json', import.meta.url);
  const { planHash, rows } = JSON.parse(readFileSync(url));
  assert.equal(planHash, result.planHash);
  assert.equal(rows.length, result.scores.length);
  return models.map(m => {
    const pair = plan.primary.map(arm => {
      const match = row => row.model === m.model && row.arm === arm;
      const { marks, usd } = result.scores.find(match);
      const { usd: costs, inputTokens, outputTokens } = rows.find(match);
      assert.equal(costs.length, size);
      assert(costs.every(c => Number.isFinite(c) && c >= 0));
      assert.equal(sumUsd(costs.map(usd => ({ usd }))), usd);
      for (const counts of [inputTokens, outputTokens]) {
        assert.equal(counts.length, size);
        assert(counts.every(n => Number.isSafeInteger(n) && n >= 0));
      }
      return { marks, costs };
    });
    const [control, tool] = pair;
    const cheaper = plan.tasks.filter((_, i) => control.marks[i] === 'P' &&
      tool.marks[i] === 'P' && tool.costs[i] < control.costs[i]).length;
    const ratio = m.controlCost && m.costPerPass !== null ? m.costPerPass / m.controlCost : null;
    const safe = !m.losses && m.passes >= size - 1;
    const endpoints = [];
    if (safe && m.status === 'promising') endpoints.push('accuracy');
    if (safe && ratio !== null && ratio <= 0.75 && cheaper >= size - 2) endpoints.push('efficiency');
    if (safe && ratio !== null && ratio <= 1 && m.gains >= plan.criteria.minNetGains) endpoints.push('completion');
    // Descriptive only. Check whether removing a single task erases the saving.
    function costExcept(row, drop) {
      const kept = row.costs.map((usd, i) => ({ usd, passed: row.marks[i] === 'P' }))
        .filter((_, i) => i !== drop);
      const passes = kept.filter(task => task.passed).length;
      return passes ? sumUsd(kept) / passes : null;
    }
    const sensitivity = plan.tasks.map((_, i) => {
      const baseline = costExcept(control, i);
      const candidate = costExcept(tool, i);
      return baseline && candidate !== null ? 100 * (1 - candidate / baseline) : null;
    });
    const minSavedPct = sensitivity.includes(null) ? null : Number(Math.min(...sensitivity).toFixed(1));
    return { idea, phase, model: m.model, control: m.controlPasses, tool: m.passes, minSavedPct,
      corrections: m.validGains, losses: m.losses, cheaper,
      savedPct: ratio === null ? null : Number((100 * (1 - ratio)).toFixed(1)), endpoints };
  });
}

export function report() {
  const registry = new Map([...studies()].map(s => [s.key, s]));
  const rows = [];
  for (const idea of ideas) {
    const [pilot, replication] = ['pilot','replication'].map(id => registry.get(idea + '/' + id));
    assert.deepEqual(pilot.plan.models, replication.plan.models);
    assert.deepEqual(pilot.plan.arms, replication.plan.arms);
    assert(replication.plan.tasks.every(task => !pilot.plan.tasks.includes(task)));
    const first = evaluate(pilot);
    rows.push(...first);
    for (const row of evaluate(replication)) {
      const original = first.find(x => x.model === row.model);
      const replicated = row.endpoints.filter(key => original.endpoints.includes(key));
      rows.push({ ...row, replicated });
    }
  }
  return rows;
}

if (import.meta.main) {
  const rows = report();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else console.table(rows.map(({ endpoints, replicated, ...row }) =>
    ({ ...row, met: endpoints.join(', '), replicated: replicated?.join(', ') ?? '' })));
}
